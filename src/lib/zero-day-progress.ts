import { rankHost, keywordSite, type RankSiteProgram, type RankSiteClient } from "../../supabase/functions/_shared/rank-site.ts";
import { websiteGrade } from "./architect-scorecard.ts";
import { auditChecks, normalizedEvidence, visibilityPlatforms, visibilityNames } from "./architect-deep-audit.ts";
import { comparableFinding, type ClientAuditRevision } from "./client-visibility-audit.ts";
import { organicKeywordLookup } from "./organic-keyword-lookup.ts";
import { ga4Months, gscMonths, type RankObservation, type RankRun, type ReportKeyword } from "./keyword-report.ts";
export type Client = {id:string;name:string;status:string;service_scope:string;dba:string|null;website_url:string|null;ga4_property:string|null;gsc_property:string|null};
export type Site={id:string;client_id:string;url:string|null};
export type Brand=RankSiteProgram&{client_id:string;ga4_property:string|null;gsc_property:string|null};
export type List={id:string;client_id:string;brand_workspace_id:string|null;version:number;status:string;keyword_ids:string[];approved_at:string|null};
export type Keyword={id:string;client_id:string;keyword:string;city:string|null;service_id:string|null;is_active:boolean;is_tracked:boolean};
export type Run=RankRun&{client_id:string};
export type Location={id:string;client_id:string;name:string;city:string|null;state:string|null;is_active:boolean};
export type Receipt={client_id:string;property:string;period:string;period_end:string;created_at:string;data:unknown};
export type Inquiry={client_id:string;source_id:string;submission_id:string;submitted_at:string;page_url:string|null};
export type Source={id:string;client_id:string;kind:string;site_url:string|null;enabled:boolean};
export type ProgressInput={clients:Client[];sites:Site[];brands:Brand[];lists:List[];keywords:Keyword[];audits:ClientAuditRevision[];observations:RankObservation[];runs:Run[];locations:Location[];ga4:Receipt[];gsc:Receipt[];inquiries:Inquiry[];sources:Source[];now:string;today:string};
const validDate=(s:string,now:string)=>Number.isFinite(Date.parse(s))&&Date.parse(s)<=Date.parse(now);
const reportKeyword=(k:Keyword):ReportKeyword=>({id:k.id,keyword:k.keyword,city:k.city,service_id:k.service_id,intent:null,priority:null,is_money:null,target_url:null,service:null,segment:null});
const unique=(ids:string[])=>new Set(ids);
function tally(list:List[],keywords:Keyword[]){
 const approved=list.filter(l=>l.status==="approved"&&!!l.approved_at);
 const current=approved.length===1?approved[0]:null;
 const first=list.filter(l=>["approved","superseded"].includes(l.status)&&!!l.approved_at).sort((a,b)=>a.version-b.version)[0];
 const cohort=first&&unique(first.keyword_ids).size===50?unique(first.keyword_ids):null;
 const currentIds=current?unique(current.keyword_ids):null;
 return {version:current?.version??null,approved:currentIds?.size??null,original:cohort?.size??null,originalApprovedAt:cohort?first.approved_at:null,retained:cohort&&currentIds?[...cohort].filter(id=>currentIds.has(id)).length:null,added:cohort&&currentIds?[...currentIds].filter(id=>!cohort.has(id)).length:null,tracked:keywords.filter(k=>k.is_active&&k.is_tracked).length};
}
function auditProgress(snapshots:ClientAuditRevision[],host:string|null,multi:boolean,today:string,clientId:string){
 const ordered=snapshots.toSorted((a,b)=>b.revision-a.revision);
 const baselines=ordered.filter(x=>x.kind==="baseline");
 const baseline=baselines.length===1?baselines[0]:null,current=ordered[0]??null;
 const baseGrade=baseline&&host&&!multi&&rankHost(baseline.website_review?.source)===host?websiteGrade(baseline.website_review,today):null;
 const latestGrade=current&&host&&!multi&&rankHost(current.website_review?.source)===host?websiteGrade(current.website_review,today):null;
 const evidence=multi||!host?{}:normalizedEvidence(current?.evidence??{},today,clientId);
 const baseEvidence=multi||!host?{}:normalizedEvidence(baseline?.evidence??{},today,clientId);
 const comparable=baseGrade&&latestGrade&&baseline&&current&&baseline.website_review?.scope===current.website_review?.scope&&baseline.website_review?.source===current.website_review?.source&&current.website_review!.asOf>=baseline.website_review!.asOf&&current.revision>baseline.revision;
 return {frozen:!!baseline&&!multi,baselineDate:!multi?baseline?.recorded_at??null:null,currentDate:!multi?current?.recorded_at??null:null,baselineGrade:baseGrade,currentGrade:latestGrade,gradeDelta:comparable?latestGrade!.score-baseGrade!.score:null,checked:Object.values(evidence).filter(f=>f.status!=="unavailable"&&f.status!=="not_applicable").length,
   channels:visibilityPlatforms.map(([id,label])=>{const f=evidence[id],v=f?.visibility;return {id,label,result:v?v.kind==="ranked"?"#"+v.rank:visibilityNames[v.kind]:null,date:f?.observed_on??null,query:v?.query??null,market:v?.market??null,environment:v?.environment??null,delta:comparableFinding(baseEvidence[id],f)};}),
   gap:auditChecks.find(c=>evidence[c.id]?.status==="gap")?.label??null
 };
}
function latestMetric(points:ReturnType<typeof ga4Months>,key:string){
 const last=points.filter(p=>p.complete&&Number.isFinite(p.values[key])&&p.values[key]>=0).at(-1);
 return last?{value:last.values[key],period:last.period,periodEnd:last.period_end}:null;
}
export function buildProgress(input:ProgressInput){
 const rows=[];
 for(const c of input.clients.filter(c=>["active","launching"].includes(c.status)&&["full","map_tracking"].includes(c.service_scope))){
  const sites=input.sites.filter(s=>s.client_id===c.id),brands=input.brands.filter(b=>b.client_id===c.id);
  const client:RankSiteClient={...c,sites,client_brand_workspaces:brands};
  const allKw=input.keywords.filter(k=>k.client_id===c.id);
  const scopes=brands.length?brands.map(b=>{const hosts=[...new Set([rankHost(b.website_url),rankHost(sites.find(x=>x.id===b.blog_site_id)?.url)].filter(Boolean))];return {id:b.id,name:b.name,host:hosts.length===1?hosts[0]!:null,brand:b}}): [{id:null,name:c.name,host: (()=>{const s=keywordSite(client,{service_id:null});return s.ok?s.host:null})(),brand:null}];
  const runs=input.runs.filter(r=>r.client_id===c.id),locations=input.locations.filter(l=>l.client_id===c.id);
  const ownRuns=new Set(runs.filter(r=>r.status==="complete"&&!!r.completed_at&&validDate(r.completed_at,input.now)).map(r=>r.id));
  const ownLocations=new Set(locations.map(l=>l.id));
  const ownAudits=input.audits.filter(a=>a.client_id===c.id&&validDate(a.recorded_at,input.now));
  const unmapped=allKw.filter(k=>k.is_active&&k.is_tracked&&!keywordSite(client,k).ok).length;
  for(const s of scopes){
   const kw=allKw.filter(k=>!s.brand||(()=>{const x=keywordSite(client,k);return x.ok&&x.program===s.id})());
   const active=kw.filter(k=>k.is_active&&k.is_tracked), activeIds=unique(active.map(k=>k.id));
   const obs=input.observations.filter(o=>activeIds.has(o.keyword_id)&&validDate(o.recorded_at,input.now));
   const attributed=obs.filter(o=>!!s.host&&o.site_host===s.host&&!!o.run_id&&ownRuns.has(o.run_id)&&!!o.location_id&&ownLocations.has(o.location_id));
   const rankRows=organicKeywordLookup({client,keywords:active.map(reportKeyword),observations:obs,runs,locations,now:input.now}).filter(r=>r.site===s.host);
   const attributedRankKeys=new Set(attributed.filter(o=>o.result_type==="organic").map(o=>o.keyword_id+"-"+o.location_id+"|"+o.recorded_at));
   const verified=rankRows.filter(r=>r.freshness.endsWith("Complete recorded run")&&["ranked","not_found"].includes(r.latest.state)&&attributedRankKeys.has(r.key+"|"+r.latest.checkedAt));
   const rankPairs=verified.filter(r=>/^(Up |Down |No change|Entered top 100|Dropped out of top 100|Not in top 100 at either check)/.test(r.movement));
   const channel=(type:RankObservation["result_type"])=>{
    const measured=attributed.filter(o=>o.result_type===type);
    return {terms:unique(measured.map(o=>o.keyword_id)).size,last:measured.map(o=>o.recorded_at).sort().at(-1)??null};
   };
   const audit=auditProgress(ownAudits,s.host,!!s.brand,input.today,c.id);
   const lists=tally(input.lists.filter(l=>l.client_id===c.id&&l.brand_workspace_id===s.id),kw);
   const ga4=ga4Months(input.ga4.filter(r=>r.client_id===c.id&&validDate(r.created_at,input.now)),s.brand?s.brand.ga4_property:c.ga4_property,s.host);
   const property=s.brand?s.brand.gsc_property:c.gsc_property;
   const distinctProperty=!s.brand||!brands.some(b=>b.id!==s.brand!.id&&!!property&&b.gsc_property===property);
   const gsc=gscMonths(input.gsc.filter(r=>r.client_id===c.id&&validDate(r.created_at,input.now)),s.host&&distinctProperty?property:null);
   const sources=input.sources.filter(r=>r.client_id===c.id&&r.kind==="website_form"&&!!s.host&&rankHost(r.site_url)===s.host);
   const sourceIds=new Set(sources.map(r=>r.id));
   // Source identity AND submitted page must agree. Counts are accepted CRM submissions,
   // not unique people, confirmed appointments or sales; no proof of complete conversion coverage.
   const clientInquiries=input.inquiries.filter(r=>r.client_id===c.id&&sourceIds.has(r.source_id)&&validDate(r.submitted_at,input.now)&&!!s.host&&rankHost(r.page_url)===s.host);
   const recent=clientInquiries.filter(r=>Date.parse(r.submitted_at)>=Date.parse(input.now)-28*86400000);
   const receiptCount=unique(recent.map(r=>r.source_id+"|"+r.submission_id)).size;
   const organic=channel("organic"),maps=channel("map_pack");
   const gap=!s.host?"Resolve website identity before comparing evidence.":s.brand?"Record explicitly brand-scoped audit evidence before showing a website grade.":!audit.frozen?"Record measured audit evidence and freeze the actual first snapshot.":audit.gap?"Review observed gap: "+audit.gap:!lists.approved?"Approve the canonical Core keyword list.":!organic.last?"Verify rank configuration and stored evidence.":"Review latest measured evidence and source coverage.";
   rows.push({clientId:c.id,scopeId:s.id,name:s.name,host:s.host,status:c.status,serviceScope:c.service_scope,lists,audit,organic,maps,unmapped,verifiedRows:verified.length,top3:verified.filter(r=>r.latest.state==="ranked"&&r.latest.position!<=3).length,top10:verified.filter(r=>r.latest.state==="ranked"&&r.latest.position!<=10).length,comparablePairs:rankPairs.length,improved:rankPairs.filter(r=>/^(Up |Entered)/.test(r.movement)).length,declined:rankPairs.filter(r=>/^(Down |Dropped)/.test(r.movement)).length,ga4:latestMetric(ga4,"website_sessions"),ga4Visitors:latestMetric(ga4,"website_users"),ga4Last:ga4.at(-1)?.period_end??null,gsc:latestMetric(gsc,"search_clicks"),gscLast:gsc.at(-1)?.period_end??null,leadReceipts:receiptCount||null,sourceConnected:sources.some(s=>s.enabled),lastLead:clientInquiries.map(r=>r.submitted_at).sort().at(-1)??null,gap});
  }
 }
 return rows;
}
export type ProgressRow=ReturnType<typeof buildProgress>[number];
