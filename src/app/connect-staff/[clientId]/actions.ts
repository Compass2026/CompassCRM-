"use server";
import {redirect,notFound} from "next/navigation";
import {candidateRpc,requireRehearsalStaff} from "@/lib/connect-rehearsal";
import {isUuid} from "@/lib/tasks";
export async function assignStaffLead(clientId:string,inquiryId:string,revision:number,requestId:string,form:FormData){
  const {supabase,scope}=await requireRehearsalStaff(clientId);
  if(scope.role==="rep")notFound();
  const path="/connect-staff/"+clientId;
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
