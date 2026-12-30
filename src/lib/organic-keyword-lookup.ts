// Read-only projection of the existing, fully paginated DataForSEO report.
// No provider, mutation, new rank storage, or Core50 policy.
import { keywordSite, onKeywordSite, type RankSiteClient } from "../../supabase/functions/_shared/rank-site.ts";
import { type RankObservation, type RankRun, type ReportKeyword, RANK_STALE_DAYS } from "./keyword-report.ts";

type Location = { id:string; name:string; city?:string|null; state?:string|null; is_active?:boolean };
type State = "ranked"|"not_found"|"not_measured"|"unverified";
type Observation = { state:State; position:number|null; checkedAt:string|null; detail:string };
export type OrganicLookupRow = {
  key:string; keyword:string; market:string; site:string; requestedMarket:string|null;
  latest:Observation; previous:Observation|null; movement:string; freshness:string;
};

const missing:Observation={state:"not_measured",position:null,checkedAt:null,detail:"No stored DataForSEO organic check"};
const ms=(value:string)=>Date.parse(value);
const valid=(p:number|null)=>Number.isInteger(p)&&p!==null&&p>=1&&p<=100;

function classify(o:RankObservation,host:string|null,ambiguous:boolean):Observation {
  const base={position:null,checkedAt:o.recorded_at};
  if(ambiguous) return {...base,state:"unverified",detail:"Duplicate records for the same check; review evidence"};
  if(!host) return {...base,state:"unverified",detail:"Keyword website is unresolved"};
  if(o.site_host&&o.site_host!==host)return {...base,state:"unverified",detail:"Stored check used a different website scope"};
  if(o.position===null){
    if(o.site_host!==host)return {...base,state:"unverified",detail:"Website scope was not recorded; absence cannot be verified"};
    return {...base,state:"not_found",detail:"Verified site scope, no website in top 100"};
  }
  if(!valid(o.position)||!onKeywordSite(o.url_ranked,host))return {...base,state:"unverified",detail:"Third-party, invalid or missing website result; not counted as rank"};
  return {state:"ranked",position:o.position,checkedAt:o.recorded_at,detail:o.site_host===host?"Own website confirmed":"Own website URL confirmed; historic site scope not recorded"};
}
function compare(a:Observation,b:Observation,prev:RankObservation,latest:RankObservation,host:string|null,runMap:Map<string,RankRun>,marketKnown:boolean) {
  const before=prev.run_id?runMap.get(prev.run_id):null, after=latest.run_id?runMap.get(latest.run_id):null;
  // Current record scope, provider, and stored location identity must match.
  // Prior and latest checks must be separate completed scheduled runs. The
  // exact device/coordinates/search settings were not historically frozen:
  // movement is labeled inferred, never claimed as an exact causal trend.
  if(!host||!marketKnown||prev.location_id!==latest.location_id||prev.site_host!==host||latest.site_host!==host||
    !before||!after||before.id===after.id||before.status!=="complete"||after.status!=="complete"||
    before.triggered_by!=="cron"||after.triggered_by!=="cron"||!["ranked","not_found"].includes(a.state)||!["ranked","not_found"].includes(b.state))
    return "Not comparable";
  if(a.state==="not_found"&&b.state==="not_found")return "Not in top 100 at either check";
  if(a.state==="not_found")return "Entered top 100";
  if(b.state==="not_found")return "Dropped out of top 100";
  const change=a.position!-b.position!;
  return change>0?"Up "+change:change<0?"Down "+Math.abs(change):"No change";
}
export function organicKeywordLookup(input:{client:RankSiteClient;keywords:ReportKeyword[];observations:RankObservation[];runs:RankRun[];locations:Location[];now:string}):OrganicLookupRow[]{
  const ids=new Set(input.keywords.map(k=>k.id));
  const locationMap=new Map(input.locations.map(l=>[l.id,l]));
  const runMap=new Map(input.runs.map(r=>[r.id,r]));
  const byKeyword=new Map<string,Map<string,RankObservation[]>>();
  for(const o of input.observations){
    if(!ids.has(o.keyword_id)||o.result_type!=="organic"||!Number.isFinite(ms(o.recorded_at))||ms(o.recorded_at)>ms(input.now))continue;
    // Only markets belonging to the selected client are resolved. An
    // unresolved market must not contribute a rank or movement.
    const group=byKeyword.get(o.keyword_id)??new Map<string,RankObservation[]>();
    const key=o.location_id??"unknown";
    const bucket=group.get(key)??[];
    bucket.push(o); group.set(key,bucket);
    byKeyword.set(o.keyword_id,group);
  }
  const result:OrganicLookupRow[]=[];
  for(const k of input.keywords){
    const scope=keywordSite(input.client,{service_id:k.service_id??null});
    const host=scope.ok?scope.host:null;
    const site=host??"Unresolved — "+(!scope.ok?scope.problem:"");
    const groups=byKeyword.get(k.id);
    if(!groups?.size){
      result.push({key:k.id+"-missing",keyword:k.keyword,market:"No recorded search market",requestedMarket:k.city,site,latest:missing,previous:null,movement:"Awaiting a check",freshness:"Not measured"});
      continue;
    }
    for(const [key,obs] of groups){
      const loc=locationMap.get(key);
      const ord=obs.toSorted((a,b)=>ms(b.recorded_at)-ms(a.recorded_at));
      const latest=ord[0],prev=ord.find(o=>ms(o.recorded_at)<ms(latest.recorded_at));
      const current=classify(latest,loc?host:null,ord.filter(o=>ms(o.recorded_at)===ms(latest.recorded_at)).length>1);
      const prior=prev?classify(prev,loc?host:null,ord.filter(o=>ms(o.recorded_at)===ms(prev.recorded_at)).length>1):null;
      const run=latest.run_id?runMap.get(latest.run_id):null;
      const old=ms(input.now)-ms(latest.recorded_at)>RANK_STALE_DAYS*86400000;
      result.push({key:k.id+"-"+key,keyword:k.keyword,site,
        market:loc?loc.name+(loc.is_active===false?" (inactive market)":""):"Unresolved recorded market",
        requestedMarket:k.city,latest:current,previous:prior,
        movement:prev&&prior?compare(prior,current,prev,latest,host,runMap,!!loc):"Awaiting a second check",
        freshness:(old?"Stale · ":"")+(run?.status==="complete"?"Complete recorded run":run?"Run "+run.status:"Run receipt unavailable")});
    }
  }
  return result;
}
