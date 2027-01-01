"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamRole } from "@/lib/team";
import { isUuid } from "@/lib/tasks";
import { centralDate } from "@/lib/compass-sales";
import { prepareReview, SOURCES, type SourceKey, type ScopeKind } from "@/lib/true-north-readiness";
import { loadTrueNorthScopes } from "@/lib/true-north-loader";
export type SaveState={error?:string;saved?:boolean};
export async function saveReview(clientId:string,kind:ScopeKind,scopeId:string,source:SourceKey,revision:number,_prev:SaveState,form:FormData):Promise<SaveState>{
 try{
  if(!isUuid(clientId)||!isUuid(scopeId)||!Object.hasOwn(SOURCES,source))throw Error("Invalid checklist target.");
  const db=await createClient();
  if((await getCurrentTeamRole(db))?.role!=="admin")throw Error("Only Compass administrators can review reporting readiness.");
  const {data:client,error:cError}=await db.from("clients").select("id").eq("id",clientId).eq("service_scope","full").in("status",["active","launching"]).maybeSingle();
  if(cError||!client)throw Error("Client is outside the current reporting scope.");
  const scope=(await loadTrueNorthScopes(db,clientId)).find(s=>s.kind===kind&&s.id===scopeId&&s.group===SOURCES[source].scope);
  if(!scope)throw Error("Source scope is missing or belongs to another client.");
  const fields:Record<string,string>={};
  for(const k of ["status","identity_note","evidence_note","data_through","baseline_on","next_action"]){const v=form.get(k);if(typeof v!=="string")throw Error("Invalid checklist field.");fields[k]=v;}
  const payload=prepareReview(fields,clientId,scope,source,revision,centralDate(new Date()));
  const {error}=await db.from("true_north_readiness_reviews").insert(payload);
  if(error)throw Error(error.code==="23505"?"This checklist changed. Refresh before saving again.":error.code==="23514"?"Check exact scope, dates and evidence.":"Review could not be saved.");
  revalidatePath("/true-north");return {saved:true};
 }catch(e){return {error:e instanceof Error?e.message:"Could not save review."};}
}
