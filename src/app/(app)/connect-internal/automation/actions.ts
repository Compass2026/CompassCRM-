"use server";
import {redirect} from "next/navigation";
import {requireHostedPilot,hostedBaseline} from "@/lib/connect-hosted";
import {isUuid} from "@/lib/tasks";
type Rpc={rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
const path="/connect-internal/automation";
const go=(result:string):never=>redirect(path+"?result="+result);
export async function classifyAutomationReview(inquiry:string,form:FormData){
 const {db,id}=await requireHostedPilot();
 const state=await hostedBaseline(db,id);
 const category=form.get("category");
 if(!state.baseline?.operationsEnabled||state.unavailable||!isUuid(inquiry)||typeof category!=="string"||!["customer_inquiry","vendor","test","spam"].includes(category))go("held");
 const r=await(db as unknown as Rpc).rpc("connect_internal_automation_classify",{p_client:id,p_inquiry:inquiry,p_category:category});
 go(r.error?"held":"saved");
}
export async function completeAutomationEffect(inquiry:string,kind:string,_form:FormData){
 const {db,id}=await requireHostedPilot();
 const state=await hostedBaseline(db,id);
 if(!state.baseline?.operationsEnabled||state.unavailable||!isUuid(inquiry)||!["in_app_notification","follow_up"].includes(kind))go("held");
 const r=await(db as unknown as Rpc).rpc("connect_internal_automation_complete",{p_client:id,p_inquiry:inquiry,p_kind:kind});
 go(r.error||r.data!==true?"held":"saved");
}
