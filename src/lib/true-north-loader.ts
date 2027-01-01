import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { readAll } from "./keyword-report-data";
import { scopes, type Review } from "./true-north-readiness";
type Db=SupabaseClient<Database>;
const count={count:"exact" as const};
export async function loadTrueNorthScopes(db:Db,clientId:string){
 const [sites,brands,locations]=await Promise.all([
  readAll((f,t)=>db.from("sites").select("id,client_id,url",count).eq("client_id",clientId).order("id").range(f,t),1000),
  readAll((f,t)=>db.from("client_brand_workspaces").select("id,client_id,name,website_url,blog_site_id,status",count).eq("client_id",clientId).order("id").range(f,t),1000),
  readAll((f,t)=>db.from("citation_locations").select("id,client_id,label,status",count).eq("client_id",clientId).order("id").range(f,t),1000),
 ]);
 if(sites.error||brands.error||locations.error)throw Error("Client reporting scopes could not be read completely.");
 return scopes(clientId,sites.rows,brands.rows,locations.rows);
}
export async function loadTrueNorth(db:Db){
 const c=await readAll((f,t)=>db.from("clients").select("id,name,status,website_url",count).in("status",["active","launching"]).eq("service_scope","full").order("name").order("id").range(f,t),500);
 if(c.error)throw Error("Client roster could not be read completely.");
 const clients=c.rows;
 if(!clients.length)return [];
 const ids=clients.map(x=>x.id);
 const [reviews,measures,sources,onboarding]=await Promise.all([
  readAll<Review>((f,t)=>db.from("true_north_readiness_latest").select("*",count).in("client_id",ids).order("client_id").order("scope_kind").order("scope_id").order("source_key").range(f,t),20000),
  readAll((f,t)=>db.from("report_measurements").select("client_id,source,window_end,scope",count).in("client_id",ids).eq("status","measured").order("id").range(f,t),50000),
  readAll((f,t)=>db.from("inquiry_sources").select("client_id,enabled",count).in("client_id",ids).eq("enabled",true).order("id").range(f,t),5000),
  readAll((f,t)=>db.from("client_onboarding_overview").select("client_id,item_key,site_id,location_id,status,title,last_verified_at",count).in("client_id",ids).order("id").range(f,t),20000),
 ]);
 if(reviews.error||measures.error||sources.error||onboarding.error)throw Error("Readiness evidence could not be read completely. No results inferred.");
 return Promise.all(clients.map(async client=>{
   const ms=measures.rows.filter(m=>m.client_id===client.id);
   const latest=(match:(s:string)=>boolean)=>ms.filter(m=>match(m.source)).reduce<string|null>((best,m)=>!best||m.window_end>best?m.window_end:best,null);
   return {client,scopes:await loadTrueNorthScopes(db,client.id),reviews:reviews.rows.filter(r=>r.client_id===client.id),onboarding:onboarding.rows.filter(r=>r.client_id===client.id),signals:{ga4:latest(s=>s==="Google Analytics 4"),gsc:latest(s=>s==="Google Search Console property totals"),gbp:latest(s=>s==="Google Business Profile via Zernio"),rankings:latest(s=>/DataForSEO.*rank|rank.*DataForSEO|BrightLocal Local Rank Tracker/i.test(s)),backlinks:latest(s=>s==="DataForSEO (unreviewed index)"),intake:sources.rows.filter(s=>s.client_id===client.id).length}};
 }));
}
