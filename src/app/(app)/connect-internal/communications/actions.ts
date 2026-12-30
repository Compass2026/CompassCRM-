"use server";
import { redirect } from "next/navigation";
import { requireHostedPilot } from "@/lib/connect-hosted";

const path="/connect-internal/communications";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const phone=/^\+[1-9][0-9]{7,14}$/;
const text=(form:FormData,key:string)=>typeof form.get(key)==="string"?String(form.get(key)).trim():"";
type Rpc={rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
const rpc=(db:unknown)=>db as Rpc;
const go=(code:string):never=>redirect(path+"?result="+code);

export async function recordWrittenConsent(binding:string,number:string,requestId:string,form:FormData){
 const {db}=await requireHostedPilot();
 if(!uuid.test(binding)||!phone.test(number)||!uuid.test(requestId)||form.get("confirm")!=="yes")go("held");
 const date=text(form,"writtenAt"),ref=text(form,"ref");
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?:[:]\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(date)||!Number.isFinite(Date.parse(date))||!ref||ref.length>500)go("held");
 const r=await rpc(db).rpc("connect_compass_number_written",{p_binding:binding,p_phone:number,p_id:requestId,p_at:date,p_ref:ref});
 go(r.error?"held":"consent_recorded");
}
export async function approveServiceReply(binding:string,number:string,intent:string,form:FormData){
 const {db}=await requireHostedPilot();
 const body=text(form,"body");
 if(!uuid.test(binding)||!phone.test(number)||!uuid.test(intent)||!body||body.length>1600||form.get("confirm")!=="yes")go("held");
 const r=await rpc(db).rpc("connect_compass_number_approve",{p_binding:binding,p_phone:number,p_intent:intent,p_body:body});
 go(r.error?"held":"approved_not_sent");
}
export async function sendApprovedReply(intent:string,form:FormData){
 const {db,id}=await requireHostedPilot();
 if(!uuid.test(intent)||form.get("confirm")!=="yes")go("held");
 const access=await rpc(db).rpc("connect_compass_number_owner_send_access",{p_client:id,p_intent:intent});
 if(access.error||access.data!==true)go("held");
 // requireHostedPilot has checked current server identity against the configured
 // Supabase origin and exact DB owner. Only the current user JWT is used here.
 const {data,error}=await db.auth.getSession();
 if(error||!data.session?.access_token)go("held");
 let result="uncertain";
 try{
   const response=await fetch(process.env.NEXT_PUBLIC_SUPABASE_URL!+"/functions/v1/connect-compass-number/send",{
    method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+data.session!.access_token},
    body:JSON.stringify({intentId:intent}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
   const p=await response.json();
   if(response.ok&&["accepted","blocked","already_claimed","rejected","uncertain","not_sent"].includes(p.kind))result=p.kind;
   else if(response.status===401||response.status===403)result="held";
 }catch{/* Transport ambiguity is never retried. */}
 go(result);
}
