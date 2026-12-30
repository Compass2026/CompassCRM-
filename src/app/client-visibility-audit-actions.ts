"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { centralDate } from "@/lib/compass-sales";
import { isUuid } from "@/lib/tasks";
import { normalizedEvidence,readFinding } from "@/lib/architect-deep-audit";
import { readPublicWebsiteFields } from "@/lib/architect-scorecard";
import { snapshotFields,type ClientAuditWrite } from "@/lib/client-visibility-audit";
export type ClientAuditActionResult={error?:string};
export async function saveClientVisibilityAudit(_previous:ClientAuditActionResult,form:FormData):Promise<ClientAuditActionResult>{
 const db=await salesAdminClient();
 const id=form.get("id");
 if(!isUuid(id))return {error:"Invalid client."};
 const [client,current,baseline]=await Promise.all([
  db.from("clients").select("id,service_scope").eq("id",id).maybeSingle(),
  db.from("client_visibility_audit_revisions").select("*").eq("client_id",id).order("revision",{ascending:false}).limit(1).maybeSingle(),
  db.from("client_visibility_audit_revisions").select("revision").eq("client_id",id).eq("kind","baseline").maybeSingle()
 ]);
 if(client.error||!client.data||!["full","map_tracking"].includes(client.data.service_scope)||current.error||baseline.error)return {error:"Client audit unavailable."};
 const revision=current.data?.revision??0;
 if(Number(form.get("revision"))!==revision)return {error:"Audit changed. Reload before saving."};
 const today=centralDate(),base=snapshotFields(current.data);
 const preserved=normalizedEvidence(base.evidence,today,id);
 if(Object.keys(preserved).length!==Object.keys(base.evidence).length)return {error:"Existing evidence needs review before changes."};
 const text=(key:string)=>{const v=form.get(key);return typeof v==="string"?v.trim():"";};
 const kind=text("kind"),note=text("change_note");
 if(!note||note.length>1000)return {error:"Record a concise change note."};
 let row:ClientAuditWrite;
 if(kind==="finding"){
  const checked=readFinding(form,today,id);if("error" in checked)return checked;
  row={...base,client_id:id,revision:revision+1,kind,evidence:{...preserved,[checked.id]:checked.finding},change_note:checked.note};
 }else if(kind==="website"){
  const checked=readPublicWebsiteFields(form,today,today);
  if("error" in checked)return checked;
  if(!checked.review)return {error:"Record ten sampled public website checks with a source, date and scope."};
  row={...base,client_id:id,revision:revision+1,kind,website_review:checked.review,change_note:note};
 }else if(kind==="roadmap"){
  const plans=["plan_30","plan_60","plan_90"].map(k=>text(k)||null);
  if(plans.some(v=>(v?.length??0)>1000))return {error:"Keep each roadmap step within 1000 characters."};
  row={...base,client_id:id,revision:revision+1,kind,plan_30:plans[0],plan_60:plans[1],plan_90:plans[2],change_note:note};
 }else if(kind==="baseline"){
  if(baseline.data||!current.data||(!Object.keys(preserved).length&&!base.website_review)||form.get("confirm_baseline")!=="yes")return {error:"Freeze only an actual recorded observation, once, after confirming the baseline."};
  row={...base,client_id:id,revision:revision+1,kind,change_note:note};
 }else return {error:"Choose an audit operation."};
 const saved=await db.from("client_visibility_audit_revisions").insert(row).select("revision").single();
 if(saved.error||!saved.data)return {error:"Audit could not be recorded; reload before retrying. Prior versions were not overwritten."};
 revalidatePath("/clients/"+id+"/visibility-audit");
 redirect("/clients/"+id+"/visibility-audit?saved=1");
}
