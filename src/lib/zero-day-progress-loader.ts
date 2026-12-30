import { type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { readAll } from "./keyword-report-data";
import { buildProgress, type Client, type Site, type Brand, type List, type Keyword, type Location, type Run, type Receipt, type Source, type Inquiry } from "./zero-day-progress";
import type { ClientAuditRevision } from "./client-visibility-audit";
import type { RankObservation } from "./keyword-report";
import { centralDate } from "./compass-sales";
export async function loadZeroDayProgress(db:SupabaseClient<Database>,now:string){
 // Caller has independently required agency admin. Reads only with the signed-in
 // session, never an admin service key. No provider requests or mutations.
 const count={count:"exact" as const};
 const fail=(label:string)=>({rows:null,error:label+" could not be read completely. No portfolio result inferred."});
 const clients=await readAll<Client>((f,t)=>db.from("clients").select("id,name,status,service_scope,dba,website_url,ga4_property,gsc_property",count).in("status",["active","launching"]).in("service_scope",["full","map_tracking"]).order("name").order("id").range(f,t),500);
 if(clients.error)return fail("Client list");
 if(!clients.rows.length)return {rows:[],error:null};
 const ids=clients.rows.map(c=>c.id);
 const [sites,brands,lists,keywords,runs,locations,ga4,gsc,inquiries,sources]=await Promise.all([
  readAll<Site>((f,t)=>db.from("sites").select("id,client_id,url",count).in("client_id",ids).order("id").range(f,t),5000),
  readAll<Brand>((f,t)=>db.from("client_brand_workspaces").select("id,client_id,name,website_url,blog_site_id,service_ids,ga4_property,gsc_property",count).in("client_id",ids).order("id").range(f,t),5000),
  readAll<List>((f,t)=>db.from("core_keyword_lists").select("id,client_id,brand_workspace_id,version,status,keyword_ids,approved_at",count).in("client_id",ids).in("status",["approved","superseded"]).order("id").range(f,t),10000),
  readAll<Keyword>((f,t)=>db.from("keywords").select("id,client_id,keyword,city,service_id,is_active,is_tracked",count).in("client_id",ids).eq("is_active",true).eq("is_tracked",true).order("id").range(f,t),10000),
  readAll<Run>((f,t)=>db.from("rank_runs").select("id,client_id,status,started_at,completed_at,checks_count,error,triggered_by",count).in("client_id",ids).order("id").range(f,t),10000),
  readAll<Location>((f,t)=>db.from("locations").select("id,client_id,name,city,state,is_active",count).in("client_id",ids).order("id").range(f,t),5000),
  readAll<Receipt>((f,t)=>db.from("ga4_performance_imports").select("client_id,property,period,period_end,created_at,data",count).in("client_id",ids).order("id").range(f,t),20000),
  readAll<Receipt>((f,t)=>db.from("gsc_performance_imports").select("client_id,property,period,period_end,created_at,data",count).in("client_id",ids).order("id").range(f,t),20000),
  readAll<Inquiry>((f,t)=>db.from("inquiries").select("client_id,source_id,submission_id,submitted_at,page_url",count).in("client_id",ids).gte("submitted_at",new Date(Date.parse(now)-28*86400000).toISOString()).order("id").range(f,t),50000),
  readAll<Source>((f,t)=>db.from("inquiry_sources").select("id,client_id,kind,site_url,enabled",count).in("client_id",ids).order("id").range(f,t),5000)
 ]);
 if(sites.error||brands.error||lists.error||keywords.error||runs.error||locations.error||ga4.error||gsc.error||inquiries.error||sources.error)return fail("One or more evidence sources");
 // A client can accumulate many full immutable revisions. Read only the
 // explicitly frozen row and most recent row, not every historic snapshot.
 const auditRows:ClientAuditRevision[]=[];
 for(let i=0;i<ids.length;i+=8){
  const batch=await Promise.all(ids.slice(i,i+8).map(async id=>{
   const [baseline,current]=await Promise.all([
    db.from("client_visibility_audit_revisions").select("*").eq("client_id",id).eq("kind","baseline").maybeSingle(),
    db.from("client_visibility_audit_revisions").select("*").eq("client_id",id).order("revision",{ascending:false}).limit(1).maybeSingle()
   ]);
   return {baseline,current};
  }));
  if(batch.some(r=>r.baseline.error||r.current.error))return fail("Audit snapshots");
  for(const r of batch){if(r.baseline.data)auditRows.push(r.baseline.data);if(r.current.data&&r.current.data.revision!==r.baseline.data?.revision)auditRows.push(r.current.data);}
 }
 const observations:RankObservation[]=[];
 for(let i=0;i<keywords.rows.length;i+=80){
  const chunk=keywords.rows.slice(i,i+80).map(k=>k.id);
  const r=await readAll<RankObservation>((f,t)=>db.from("rank_snapshots").select("keyword_id,location_id,result_type,position,url_ranked,recorded_at,run_id,site_host",count).in("keyword_id",chunk).eq("source","dataforseo").order("id").range(f,t),50000);
  if(r.error)return fail("Stored rank observations");
  observations.push(...r.rows);
  if(observations.length>100000)return fail("Stored rank observations exceed dashboard limit");
 }
 return {rows:buildProgress({clients:clients.rows,sites:sites.rows,brands:brands.rows,lists:lists.rows,keywords:keywords.rows,audits:auditRows,runs:runs.rows,locations:locations.rows,ga4:ga4.rows,gsc:gsc.rows,inquiries:inquiries.rows,sources:sources.rows,observations,now,today:centralDate(new Date(now))}),error:null};
}
