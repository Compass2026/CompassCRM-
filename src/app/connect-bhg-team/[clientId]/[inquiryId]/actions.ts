"use server";
import {redirect} from "next/navigation";
import {bhgWebsiteAutomationEnabled,candidateRpc,requireBHGStaffDetail} from "@/lib/connect-bhg-staff";
import {isUuid} from "@/lib/tasks";
function text(form:FormData,key:string){const value=form.get(key);return typeof value==="string"?value.trim():"";}
function day(value:string){return /^\d{4}-\d{2}-\d{2}$/.test(value)?value:null;}
function cents(value:string):number|null|undefined{
 if(!value)return null;
 if(!/^\d{1,9}(\.\d{1,2})?$/.test(value))return undefined;
 const [whole,fraction=""]=value.split(".");
 const n=Number(whole)*100+Number(fraction.padEnd(2,"0"));
 return Number.isSafeInteger(n)&&n>=1&&n<=99999999999?n:undefined;
}
const pathFor=(c:string,i:string)=>"/connect-bhg-team/"+c+"/"+i;
const issues=(error:{message:string;code?:string})=>
 error.message==="staff_closed_sale_requires_manager"?"manager_review":error.code==="40001"?"changed":error.code==="22023"&&error.message==="possible_duplicate"?"duplicate":
 error.code==="22023"?"invalid":"unavailable";
async function verifyRequest(clientId:string,inquiryId:string,assignment:number,request:string){
 const {supabase,detail}=await requireBHGStaffDetail(clientId,inquiryId);
 if(!isUuid(request)||!Number.isSafeInteger(assignment)||assignment<0)redirect(pathFor(clientId,inquiryId)+"?issue=invalid");
 // No hidden form field can silently adopt a new assignment revision.
 if(detail.assignment_revision!==assignment)redirect(pathFor(clientId,inquiryId)+"?issue=changed");
 return {supabase,detail,path:pathFor(clientId,inquiryId)};
}
export async function addStaffNote(clientId:string,inquiryId:string,assignment:number,request:string,form:FormData){
 const {supabase,path}=await verifyRequest(clientId,inquiryId,assignment,request);
 const body=text(form,"note");
 if(!body||body.length>5000)redirect(path+"?issue=invalid");
 const {error}=await candidateRpc(supabase,"connect_product_staff_add_note",{p_client:clientId,p_inquiry:inquiryId,p_assignment:assignment,p_request:request,p_body:body});
 if(error)redirect(path+"?issue="+issues(error));
 redirect(path+"?saved=note");
}
export async function saveStaffFollowup(clientId:string,inquiryId:string,assignment:number,request:string,revision:number,action:string,form:FormData){
 const {supabase,path}=await verifyRequest(clientId,inquiryId,assignment,request);
 if(!Number.isSafeInteger(revision)||revision<0||!["scheduled","rescheduled","completed"].includes(action))redirect(path+"?issue=invalid");
 const due=action==="completed"?null:day(text(form,"due"));
 const task=action==="completed"?null:text(form,"task");
 if(action!=="completed"&&(!due||!task||task.length>160))redirect(path+"?issue=invalid");
 const {error}=await candidateRpc(supabase,"connect_product_staff_followup",{p_client:clientId,p_inquiry:inquiryId,p_assignment:assignment,p_request:request,p_revision:revision,p_action:action,p_due:due,p_task:task});
 if(error)redirect(path+"?issue="+issues(error));
 redirect(path+"?saved=followup");
}
export async function saveStaffSale(clientId:string,inquiryId:string,assignment:number,request:string,revision:number,status:string,statusChanged:string|null,form:FormData){
 const {supabase,detail,path}=await verifyRequest(clientId,inquiryId,assignment,request);
 const stage=text(form,"stage");
 const estimate=cents(text(form,"estimate"));
 const agreed=stage==="won"?cents(text(form,"agreed")):null;
 const reason=stage==="lost"?text(form,"reason"):null;
 const outcome=stage==="won"||stage==="lost"?day(text(form,"outcome")):null;
 const distinct=detail.role!=="rep"&&form.get("distinct")==="yes";
 if(!Number.isSafeInteger(revision)||revision<0||!["new","contacted","estimate","won","lost"].includes(stage)||
   estimate===undefined||agreed===undefined||(stage==="estimate"&&!estimate)||(stage==="won"&&!agreed)||
   (stage==="lost"&&(!reason||reason.length>200))||(["won","lost"].includes(stage)&&!outcome))redirect(path+"?issue=invalid");
 const {error}=await candidateRpc(supabase,"connect_product_staff_sale",{p_client:clientId,p_inquiry:inquiryId,p_assignment:assignment,p_request:request,p_revision:revision,p_status:status,p_changed:statusChanged,p_stage:stage,p_estimate:estimate,p_agreed:agreed,p_reason:reason,p_outcome:outcome,p_distinct:distinct});
 if(error)redirect(path+"?issue="+issues(error));
 redirect(path+"?saved=sale");
}

export async function classifyWebsiteAutomation(clientId:string,inquiryId:string,assignment:number,receipt:string,request:string,form:FormData){
 if(!bhgWebsiteAutomationEnabled())redirect(pathFor(clientId,inquiryId)+"?issue=automation_held");
 const {supabase,detail,path}=await verifyRequest(clientId,inquiryId,assignment,request);
 const category=text(form,"category");
 if(detail.role!=="manager"||!isUuid(receipt)||!["customer_inquiry","vendor","test","spam"].includes(category))
  redirect(path+"?issue=automation_held");
 const response=await candidateRpc(supabase,"connect_bhg_website_automation_classify",{
  p_client:clientId,p_inquiry:inquiryId,p_receipt:receipt,p_category:category,p_request:request
 });
 if(response.error)redirect(path+"?issue=automation_held");
 redirect(path+"?saved=automation");
}
