"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { centralDate } from "@/lib/compass-sales";
import { isUuid } from "@/lib/tasks";
import { normalizedEvidence,readFinding } from "@/lib/architect-deep-audit";
export type DeepAuditResult={error?:string};
export async function saveArchitectFinding(_previous:DeepAuditResult,form:FormData):Promise<DeepAuditResult>{
 const db=await salesAdminClient();
 const id=form.get("id");
 if(!isUuid(id))return {error:"Invalid prospect."};
 const {data:current,error}=await db.from("compass_sales_prospects").select("id,revision,architect_status,architect_deep_audit,last_change_note").eq("id",id).maybeSingle();
 if(error||!current)return {error:"Deep audit unavailable. Refresh after checking the deployment."};
 if(current.architect_status==="not_started")return {error:"Start an Architect draft on the prospect record first."};
 if(Number(form.get("revision"))!==current.revision)return {error:"This prospect changed. Reload before recording evidence."};
 const today=centralDate(),checked=readFinding(form,today);
 if("error" in checked)return checked;
 if("Architect deep audit: "+checked.note===current.last_change_note)return {error:"Use a new change note."};
 const preserved=normalizedEvidence(current.architect_deep_audit,today);
 // Fail closed rather than accidentally discarding a future/unknown schema.
 if(Object.keys(preserved).length!==Object.keys(current.architect_deep_audit??{}).length)return {error:"Existing audit evidence needs review before updating."};
 const evidence={...preserved,[checked.id]:checked.finding};
 const saved=await db.from("compass_sales_prospects").update({architect_deep_audit:evidence,last_change_note:"Architect deep audit: "+checked.note})
   .eq("id",id).eq("revision",current.revision).select("id").maybeSingle();
 if(saved.error)return {error:"Evidence could not be saved. No success was recorded."};
 if(!saved.data)return {error:"The prospect changed during saving. Reload the latest record."};
 revalidatePath("/sales/"+id); revalidatePath("/sales/"+id+"/deep-audit");
 redirect("/sales/"+id+"/deep-audit?saved=1#"+checked.id);
}
