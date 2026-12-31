"use server";
import {redirect,notFound} from "next/navigation";
import {candidateRpc,requireBHGStaff} from "@/lib/connect-bhg-staff";
import {isUuid} from "@/lib/tasks";
export async function assignStaffLead(clientId:string,inquiryId:string,revision:number,requestId:string,form:FormData){
  const {supabase,scope}=await requireBHGStaff(clientId);
  if(scope.role==="rep")notFound();
  const path="/connect-bhg-team/"+clientId;
  const choice=form.get("assignee");
  const assignee=typeof choice==="string"&&choice?choice:null;
  if(!isUuid(inquiryId)||!isUuid(requestId)||(assignee&&!isUuid(assignee))||!Number.isSafeInteger(revision)||revision<0){
    redirect(path+"?issue=invalid");
  }
  const {error}=await candidateRpc(supabase,"connect_product_assign_lead",{
    p_client:clientId,p_inquiry:inquiryId,p_assignee:assignee,p_expected:revision,p_request:requestId,
  });
  if(error)redirect(path+"?issue="+(error.code==="40001"?"changed":"unavailable"));
  redirect(path+"?saved=1");
}

export async function stageRoster(clientId:string,requestId:string,form:FormData){
  const {supabase,scope}=await requireBHGStaff(clientId);if(scope.role!=="manager")notFound();
  const path="/connect-bhg-team/"+clientId,n=form.get("name"),r=form.get("role");
  if(typeof n!=="string"||n.trim().length<2||n.trim().length>100||typeof r!=="string"||r!=="rep"||!isUuid(requestId))redirect(path+"?issue=invalid");
  const {error}=await candidateRpc(supabase,"connect_bhg_stage_roster_request",{p_client:clientId,p_request:requestId,p_name:n.trim(),p_role:r});
  if(error)redirect(path+"?issue=unavailable");redirect(path+"?saved=roster");
}
