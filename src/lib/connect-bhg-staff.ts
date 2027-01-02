import "server-only";
import {notFound,redirect} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {connectTimeZone} from "@/lib/connect-business-time";
import {hostedPilotClient} from "@/lib/connect-hosted-scope";
import {isUuid} from "@/lib/tasks";

export function bhgStaffRehearsal() {
 if(process.env.COMPASS_CONNECT_BHG_STAFF_REHEARSAL!=="1")return false;
 try { const u=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL??"");return u.protocol==="http:"&&["127.0.0.1","localhost"].includes(u.hostname)&&!u.username&&!u.password; }catch{return false;}
}
export function bhgStaffClient(){
 const id=process.env.COMPASS_CONNECT_BHG_STAFF_CLIENT_ID;
 if(!id||!isUuid(id))return null;
 if(bhgStaffRehearsal())return id;
 return hostedPilotClient({COMPASS_CONNECT_HOSTED_ENABLED:process.env.COMPASS_CONNECT_BHG_STAFF_ENABLED,COMPASS_CONNECT_HOSTED_CLIENT_ID:id,COMPASS_CONNECT_HOSTED_SUPABASE_ORIGIN:process.env.COMPASS_CONNECT_BHG_STAFF_SUPABASE_ORIGIN,NEXT_PUBLIC_SUPABASE_URL:process.env.NEXT_PUBLIC_SUPABASE_URL});
}
type Client=Awaited<ReturnType<typeof createClient>>;
type CandidateArgs={
  connect_product_staff_leads:{p_client:string};
  connect_product_staff_roster:{p_client:string};
  connect_product_staff_detail:{p_client:string;p_inquiry:string};
  connect_product_staff_add_note:{p_client:string;p_inquiry:string;p_assignment:number;p_request:string;p_body:string};
  connect_product_staff_followup:{p_client:string;p_inquiry:string;p_assignment:number;p_request:string;p_revision:number;p_action:string;p_due:string|null;p_task:string|null};
  connect_product_staff_sale:{p_client:string;p_inquiry:string;p_assignment:number;p_request:string;p_revision:number;p_status:string;p_changed:string|null;p_stage:string;p_estimate:number|null;p_agreed:number|null;p_reason:string|null;p_outcome:string|null;p_distinct:boolean};
  connect_product_assign_lead:{p_client:string;p_inquiry:string;p_assignee:string|null;p_expected:number;p_request:string};
  connect_bhg_staff_manager_dashboard:{p_client:string};
  connect_bhg_staff_readiness:{p_client:string};
  connect_bhg_stage_roster_request:{p_client:string;p_request:string;p_name:string;p_role:string};
  connect_bhg_website_automation_status:{p_client:string;p_inquiry:string};
  connect_bhg_website_automation_queue:{p_client:string};
  connect_bhg_website_automation_classify:{p_client:string;p_inquiry:string;p_receipt:string;p_category:string;p_request:string};
};
type Result={data:unknown;error:{message:string;code?:string}|null};
type CandidateRpc={rpc<K extends keyof CandidateArgs>(name:K,args:CandidateArgs[K]):PromiseLike<Result>};
// Local schema contract only. Generated production database types stay untouched.
export function candidateRpc<K extends keyof CandidateArgs>(client:Client,name:K,args:CandidateArgs[K]){
  return (client as unknown as CandidateRpc).rpc(name,args);
}
type StaffLead={id:string;name:string;service_type:string|null;status:string;received_at:string;assigned_member_id:string|null;assignment_revision:number;assigned_name:string|null;assignee_active:boolean};
type StaffScope={client_id:string;business_name:string;role:"manager"|"rep";rows:StaffLead[];limit:number};
type StaffMember={id:string;name:string;role:string};
export async function BHGStaffSession(clientId:string){
  if(bhgStaffClient()!==clientId)notFound();
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect("/login");
  const response=await candidateRpc(supabase,"connect_product_staff_leads",{p_client:clientId});
  const scope=response.data as StaffScope|null;
  if(response.error||!scope||scope.client_id!==clientId||!["manager","rep"].includes(scope.role)||!Array.isArray(scope.rows))return {supabase,scope:null};
  return {supabase,scope};
}
export async function bhgStaffRoster(supabase:Client,clientId:string):Promise<StaffMember[]>{
  const response=await candidateRpc(supabase,"connect_product_staff_roster",{p_client:clientId});
  return !response.error&&Array.isArray(response.data)?response.data as StaffMember[]:[];
}

type StaffDetail={
  client_id:string;id:string;name:string;email:string|null;phone:string|null;
  service_type:string|null;message:string;received_at:string;status:string;
  status_changed_at:string|null;time_zone:string;business_today:string;role:"manager"|"rep";
  assignment_revision:number;
  notes:Array<{id:string;body:string;author_name:string;author_kind:string;created_at:string}>;
  followup:{revision:number;action:string;due:string;task:string}|null;
  sale:{revision:number;requires_manager_correction:boolean;stage?:string;estimate?:number|null;agreed?:number|null;reason?:string|null;outcome?:string|null}|null;
};
export async function requireBHGStaffDetail(clientId:string,inquiryId:string){
  if(bhgStaffClient()!==clientId||!isUuid(inquiryId))notFound();
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect("/login");
  const response=await candidateRpc(supabase,"connect_product_staff_detail",{p_client:clientId,p_inquiry:inquiryId});
  const detail=response.data as StaffDetail|null;
  if(response.error||!detail||detail.client_id!==clientId||detail.id!==inquiryId||
     !["manager","rep"].includes(detail.role)||!Array.isArray(detail.notes)||!connectTimeZone(detail.time_zone)||
     !/^\d{4}-\d{2}-\d{2}$/.test(detail.business_today)||!Number.isSafeInteger(detail.assignment_revision)||detail.assignment_revision<0)notFound();
  return {supabase,detail};
}

export async function requireBHGStaff(clientId:string){const result=await BHGStaffSession(clientId);if(!result.scope)notFound();return {supabase:result.supabase,scope:result.scope};}
type Readiness={client_id:string;enabled:boolean;manager_ready:boolean;active_staff:number;proposed_roster_count:number;existing_inquiry_records:number};
export async function bhgStaffReadiness(supabase:Client,clientId:string){
 const r=await candidateRpc(supabase,"connect_bhg_staff_readiness",{p_client:clientId});const v=r.data as Readiness|null;
 return !r.error&&v?.client_id===clientId&&typeof v.enabled==="boolean"?v:null;
}
type Score={client_id:string;summary:{inquiry_records:number;open_records:number;unassigned_open:number};staff:Array<{id:string;name:string;role:string;active:boolean;assigned:number;open:number;overdue_followups:number}>;roster_requests:Array<{id:string;name:string;role:string;state:string}>;response_time:{state:"not_measured";reason:string}};
export async function bhgStaffScore(supabase:Client,clientId:string){
 const r=await candidateRpc(supabase,"connect_bhg_staff_manager_dashboard",{p_client:clientId});const v=r.data as Score|null;
 return !r.error&&v?.client_id===clientId&&Array.isArray(v.staff)&&Array.isArray(v.roster_requests)&&v.response_time.state==="not_measured"?v:null;
}

// No environment flag is configured by this draft. Even if enabled locally,
// the database independently enforces the exact staff identity and settings.
export function bhgWebsiteAutomationEnabled(){
 return process.env.COMPASS_CONNECT_BHG_WEBSITE_AUTOMATION_ENABLED==="1"&&bhgStaffClient()!==null;
}
export type WebsiteAutomationStatus =
 {state:"disabled"|"not_eligible"}|
 {state:"not_classified";receipt_id:string}|
 {category:"customer_inquiry"|"vendor"|"test"|"spam";due_at:string|null;followup_state:string;ack_intent:boolean;ack_reason:string;acknowledgment:"not_sent"|"pending"|"submitted"|"delivered"|"failed"};
function parseWebsiteAutomationStatus(data:unknown):WebsiteAutomationStatus|null{
 if(!data||typeof data!=="object")return null;
 const v=data as Record<string,unknown>;
 if(v.state==="disabled"||v.state==="not_eligible")return {state:v.state};
 if(v.state==="not_classified"&&typeof v.receipt_id==="string"&&isUuid(v.receipt_id))
  return {state:"not_classified",receipt_id:v.receipt_id};
 if(typeof v.category==="string"&&["customer_inquiry","vendor","test","spam"].includes(v.category)&&
   (v.due_at===null||(typeof v.due_at==="string"&&Number.isFinite(Date.parse(v.due_at))))&&
   typeof v.followup_state==="string"&&["none","held","due","scheduled","needs_manual_response"].includes(v.followup_state)&&
   typeof v.ack_intent==="boolean"&&typeof v.ack_reason==="string"&&typeof v.acknowledgment==="string"&&["not_sent","pending","submitted","delivered","failed"].includes(v.acknowledgment))
    return v as WebsiteAutomationStatus;
 return null;
}

export async function bhgWebsiteAutomationStatus(db:Client,clientId:string,inquiryId:string):Promise<WebsiteAutomationStatus|null>{
 if(!bhgWebsiteAutomationEnabled()||bhgStaffClient()!==clientId||!isUuid(inquiryId))return null;
 const r=await candidateRpc(db,"connect_bhg_website_automation_status",{p_client:clientId,p_inquiry:inquiryId});
 return r.error?null:parseWebsiteAutomationStatus(r.data);
}
export async function bhgWebsiteAutomationQueue(db:Client,clientId:string){
 if(!bhgWebsiteAutomationEnabled()||bhgStaffClient()!==clientId)return null;
 const r=await candidateRpc(db,"connect_bhg_website_automation_queue",{p_client:clientId});
 if(r.error||!r.data||typeof r.data!=="object")return null;
 const v=r.data as Record<string,unknown>;
 if(v.state!=="ready"||v.limit!==50||!Array.isArray(v.rows)||v.rows.length>50)return null;
 const rows:Array<{inquiry_id:string;review:WebsiteAutomationStatus}>=[];
 for(const item of v.rows){
  if(!item||typeof item.inquiry_id!=="string"||!isUuid(item.inquiry_id))return null;
  const review=parseWebsiteAutomationStatus(item.review);if(!review)return null;
  rows.push({inquiry_id:item.inquiry_id,review});
 }
 return rows;
}
