import "server-only";
import {notFound,redirect} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {connectTimeZone} from "@/lib/connect-business-time";
import {isUuid} from "@/lib/tasks";

// This backed UI is deliberately reachable only in the isolated local
// PostgREST replay. It is not a flag for opening a hosted production workspace.
export function connectRehearsalEnabled() {
  if(process.env.COMPASS_CONNECT_REHEARSAL!=="1")return false;
  try {
    const endpoint=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL??"");
    return endpoint.protocol==="http:" && (endpoint.hostname==="127.0.0.1"||endpoint.hostname==="localhost");
  } catch {return false;}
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
  connect_baseline_read:{p_client:string};
  connect_baseline_prepare:{p_client:string;p_time_zone:string};
  connect_baseline_manual_lead:{p_client:string;p_request:string;p_name:string;p_email:string|null;p_phone:string|null;p_service:string|null;p_message:string};
};
type Result={data:unknown;error:{message:string;code?:string}|null};
type CandidateRpc={rpc<K extends keyof CandidateArgs>(name:K,args:CandidateArgs[K]):PromiseLike<Result>};
// Local schema contract only. Generated production database types stay untouched.
export function candidateRpc<K extends keyof CandidateArgs>(client:Client,name:K,args:CandidateArgs[K]){
  return (client as unknown as CandidateRpc).rpc(name,args);
}
export async function requireRehearsalAdmin(clientId:string){
  if(!connectRehearsalEnabled()||!isUuid(clientId))notFound();
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect("/login");
  const {data:member,error}=await supabase.from("team_members").select("id,role")
    .eq("auth_user_id",user.id).maybeSingle();
  if(error||member?.role!=="admin")notFound();
  const result=await supabase.from("clients").select("id,name").eq("id",clientId).maybeSingle();
  if(result.error||!result.data)notFound();
  return {supabase,client:result.data};
}
export function parseBaseline(value:unknown){
  if(!value||typeof value!=="object")return null;
  const row=value as Record<string,unknown>;
  const timeZone=connectTimeZone(row.time_zone);
  if(typeof row.operations_enabled!=="boolean"||typeof row.contact_import_enabled!=="boolean"||
    (row.contact_import_enabled&&!row.operations_enabled))return null;
  const expectedState=row.operations_enabled?"internal_operations_enabled":"prepared_not_activated";
  return row.state===expectedState&&row.outbound_enabled===false&&
    row.ai_actions_enabled===false&&row.billing_enabled===false&&timeZone
    ?{timeZone,operationsEnabled:row.operations_enabled,contactImportEnabled:row.contact_import_enabled}:null;
}

type StaffLead={id:string;name:string;service_type:string|null;status:string;received_at:string;assigned_member_id:string|null;assignment_revision:number;assigned_name:string|null;assignee_active:boolean};
type StaffScope={client_id:string;business_name:string;role:"owner"|"manager"|"rep";rows:StaffLead[];limit:number};
type StaffMember={id:string;name:string;role:string};
export async function requireRehearsalStaff(clientId:string){
  if(!connectRehearsalEnabled()||!isUuid(clientId))notFound();
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect("/login");
  const response=await candidateRpc(supabase,"connect_product_staff_leads",{p_client:clientId});
  const scope=response.data as StaffScope|null;
  if(response.error||!scope||scope.client_id!==clientId||!["owner","manager","rep"].includes(scope.role)||!Array.isArray(scope.rows))notFound();
  return {supabase,scope};
}
export async function rehearsalRoster(supabase:Client,clientId:string):Promise<StaffMember[]>{
  const response=await candidateRpc(supabase,"connect_product_staff_roster",{p_client:clientId});
  return !response.error&&Array.isArray(response.data)?response.data as StaffMember[]:[];
}

type StaffDetail={
  client_id:string;id:string;name:string;email:string|null;phone:string|null;
  service_type:string|null;message:string;received_at:string;status:string;
  status_changed_at:string|null;time_zone:string;business_today:string;role:"owner"|"manager"|"rep";
  assignment_revision:number;
  notes:Array<{id:string;body:string;author_name:string;author_kind:string;created_at:string}>;
  followup:{revision:number;action:string;due:string;task:string}|null;
  sale:{revision:number;requires_manager_correction:boolean;stage?:string;estimate?:number|null;agreed?:number|null;reason?:string|null;outcome?:string|null}|null;
};
export async function requireRehearsalStaffDetail(clientId:string,inquiryId:string){
  if(!connectRehearsalEnabled()||!isUuid(clientId)||!isUuid(inquiryId))notFound();
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)redirect("/login");
  const response=await candidateRpc(supabase,"connect_product_staff_detail",{p_client:clientId,p_inquiry:inquiryId});
  const detail=response.data as StaffDetail|null;
  if(response.error||!detail||detail.client_id!==clientId||detail.id!==inquiryId||
     !["owner","manager","rep"].includes(detail.role)||!Array.isArray(detail.notes)||!connectTimeZone(detail.time_zone)||
     !/^\d{4}-\d{2}-\d{2}$/.test(detail.business_today)||!Number.isSafeInteger(detail.assignment_revision)||detail.assignment_revision<0)notFound();
  return {supabase,detail};
}
