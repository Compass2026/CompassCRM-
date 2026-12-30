import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { readAll } from "./keyword-report-data";
import { organicKeywordLookup, type OrganicLookupRow } from "./organic-keyword-lookup";
import type { RankObservation, RankRun, ReportKeyword } from "./keyword-report";
import { keywordSite, type RankSiteClient, type RankSiteProgram } from "../../supabase/functions/_shared/rank-site.ts";

const SIZE=25;
const MAX_METADATA=10000;
type Client={id:string;name:string;dba:string|null;website_url:string|null};
type KW={id:string;client_id:string;keyword:string;city:string|null;service_id:string|null};
type Site={client_id:string;id:string;url:string|null};
type Brand=RankSiteProgram&{client_id:string};
type Location={id:string;client_id:string;name:string;city:string|null;state:string|null;is_active:boolean};
type Receipt=RankRun&{client_id:string};
export type AgencyRankRow=OrganicLookupRow&{clientId:string;clientName:string};
export type AgencyRankFilter={client:string;site:string;query:string;page:number};
export type AgencyRankData={clients:Client[];sites:string[];rows:AgencyRankRow[];totalKeywords:number;totalClients:number;noTrackedClients:Client[];page:number;pages:number;filter:AgencyRankFilter};
function reportKeyword(k:KW):ReportKeyword {
  return {id:k.id,keyword:k.keyword,city:k.city,service_id:k.service_id,intent:null,priority:null,is_money:null,target_url:null,service:null,segment:null};
}
// The caller must independently require agency admin. This reader uses only
// the caller's RLS-enforced session, exact counts, and stored rank metadata.
// Metadata is bounded; expensive rank history is fetched only for the current
// page of keyword identities. No provider calls or data writes.
export async function loadAgencyOrganicIndex(db:SupabaseClient<Database>,filter:AgencyRankFilter,now:string):Promise<{data:AgencyRankData|null;error:string|null}> {
  const c={count:"exact" as const};
  const fail=(label:string)=>({data:null,error:label+" could not be read completely. Please retry or narrow the client filter."});
  const clients=await readAll<Client>((f,t)=>db.from("clients").select("id,name,dba,website_url",c).order("name").order("id").range(f,t),MAX_METADATA);
  if(clients.error)return fail("Client list");
  if(filter.client&&!clients.rows.some(x=>x.id===filter.client))return fail("Selected client");
  const [sites,brands,kw]=await Promise.all([
    readAll<Site>((f,t)=>{const q=db.from("sites").select("client_id,id,url",c);return(filter.client?q.eq("client_id",filter.client):q).order("id").range(f,t)},MAX_METADATA),
    readAll<Brand>((f,t)=>{const q=db.from("client_brand_workspaces").select("client_id,id,name,website_url,blog_site_id,service_ids",c);return(filter.client?q.eq("client_id",filter.client):q).order("id").range(f,t)},MAX_METADATA),
    readAll<KW>((f,t)=>{const q=db.from("keywords").select("id,client_id,keyword,city,service_id",c).eq("is_active",true).eq("is_tracked",true);return(filter.client?q.eq("client_id",filter.client):q).order("keyword").order("id").range(f,t)},MAX_METADATA),
  ]);
  if(sites.error||brands.error||kw.error)return fail("Tracked keyword metadata");
  const scope=new Map<string,RankSiteClient>();
  for(const client of clients.rows)scope.set(client.id,{name:client.name,dba:client.dba,website_url:client.website_url,sites:[],client_brand_workspaces:[]});
  for(const site of sites.rows)scope.get(site.client_id)?.sites?.push(site);
  for(const brand of brands.rows)scope.get(brand.client_id)?.client_brand_workspaces?.push(brand);
  const scoped=kw.rows.flatMap(k=>{const owner=scope.get(k.client_id);if(!owner)return [];const s=keywordSite(owner,k);return [{k,host:s.ok?s.host:"Unresolved",name:owner.name}]});
  const uniqueSites=[...new Set(scoped.map(x=>x.host))].sort();
  if(filter.site&&!uniqueSites.includes(filter.site))return fail("Selected website scope");
  const query=filter.query.toLocaleLowerCase();
  const matched=scoped.filter(x=>(!filter.site||x.host===filter.site)&&[x.k.keyword,x.k.city,x.name,x.host].some(y=>y?.toLocaleLowerCase().includes(query)));
  const pages=Math.max(1,Math.ceil(matched.length/SIZE));
  const page=Math.min(filter.page,pages);
  const selected=matched.slice((page-1)*SIZE,page*SIZE);
  const clientIds=[...new Set(selected.map(x=>x.k.client_id))];
  const rows:AgencyRankRow[]=[];
  if(selected.length){
    const obs=await readAll<RankObservation>((f,t)=>db.from("rank_snapshots").select("keyword_id,location_id,result_type,position,url_ranked,recorded_at,run_id,site_host",c).in("keyword_id",selected.map(x=>x.k.id)).eq("source","dataforseo").eq("result_type","organic").order("recorded_at").order("id").range(f,t),50000);
    if(obs.error)return fail("Selected keyword rank history");
    // Resolve only the selected clients' known market/run identities, never a foreign record.
    const locations=await readAll<Location>((f,t)=>db.from("locations").select("client_id,id,name,city,state,is_active",c).in("client_id",clientIds).order("id").range(f,t),MAX_METADATA);
    if(locations.error)return fail("Selected market receipts");
    const runIds=[...new Set(obs.rows.flatMap(x=>x.run_id?[x.run_id]:[]))];
    const receipts:Receipt[]=[];
    for(let i=0;i<runIds.length;i+=80){
      const runs=await readAll<Receipt>((f,t)=>db.from("rank_runs").select("client_id,id,status,started_at,completed_at,checks_count,error,triggered_by",c).in("client_id",clientIds).in("id",runIds.slice(i,i+80)).order("id").range(f,t),80);
      if(runs.error)return fail("Selected rank run receipts");
      receipts.push(...runs.rows);
    }
    const byKey=new Map<string,AgencyRankRow[]>();
    for(const id of clientIds){
      const own=selected.filter(x=>x.k.client_id===id);
      const ids=new Set(own.map(x=>x.k.id));
      // The projection itself also validates website, timestamp, market and
      // run completeness before classifying or comparing a stored observation.
      const list=organicKeywordLookup({client:scope.get(id)!,keywords:own.map(x=>reportKeyword(x.k)),observations:obs.rows.filter(x=>ids.has(x.keyword_id)),locations:locations.rows.filter(x=>x.client_id===id),runs:receipts.filter(x=>x.client_id===id),now});
      for(const x of own)byKey.set(x.k.id,list.filter(y=>y.key.startsWith(x.k.id+"-")).map(y=>({...y,clientId:id,clientName:x.name})));
    }
    for(const x of selected)rows.push(...(byKey.get(x.k.id)??[]));
  }
  const hasTracked=new Set(scoped.map(x=>x.k.client_id));
  return {error:null,data:{clients:clients.rows,sites:uniqueSites,rows,totalKeywords:matched.length,totalClients:clients.rows.length,noTrackedClients:clients.rows.filter(x=>(!filter.client||x.id===filter.client)&&!hasTracked.has(x.id)),page,pages,filter}};
}
