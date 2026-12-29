"use server";
import {redirect} from "next/navigation";
import {candidateRpc,requireRehearsalAdmin} from "@/lib/connect-rehearsal";
import {isUuid} from "@/lib/tasks";
import {connectTimeZone} from "@/lib/connect-business-time";
function value(form:FormData,key:string){const v=form.get(key);return typeof v==="string"?v.trim():"";}
const route=(clientId:string)=>"/connect-workspace/"+clientId;
export async function prepareWorkspace(clientId:string,form:FormData){
  const {supabase}=await requireRehearsalAdmin(clientId);
  const zone=connectTimeZone(value(form,"timeZone"));
  if(!zone)redirect(route(clientId)+"?issue=timezone");
  const {error}=await candidateRpc(supabase,"connect_baseline_prepare",{p_client:clientId,p_time_zone:zone});
  if(error)redirect(route(clientId)+"?issue=prepare");
  redirect(route(clientId));
}
export async function createManualLead(clientId:string,requestId:string,form:FormData){
  const {supabase}=await requireRehearsalAdmin(clientId);
  if(!isUuid(requestId))redirect(route(clientId)+"?issue=request");
  const {data,error}=await candidateRpc(supabase,"connect_baseline_manual_lead",{
    p_client:clientId,p_request:requestId,p_name:value(form,"name"),p_email:value(form,"email")||null,
    p_phone:value(form,"phone")||null,p_service:value(form,"service")||null,p_message:value(form,"message"),
  });
  if(error)redirect(route(clientId)+"?issue="+(error.code==="40001"?"request":error.code==="22023"?"validation":"unavailable"));
  const saved=data as {inquiry_id?:unknown}|null;
  if(typeof saved?.inquiry_id!=="string"||!isUuid(saved.inquiry_id))redirect(route(clientId)+"?issue=receipt");
  redirect(route(clientId)+"?saved="+saved.inquiry_id);
}
