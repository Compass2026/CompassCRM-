"use server";
import { notFound, redirect } from "next/navigation";
import { requireHostedPilot, hostedBaseline } from "@/lib/connect-hosted";
import { isUuid } from "@/lib/tasks";
async function scope(inquiryId:string) {
  if (!isUuid(inquiryId)) notFound();
  const {db,id}=await requireHostedPilot();
  const state=await hostedBaseline(db,id);
  if (!state.baseline?.operationsEnabled || state.unavailable) notFound();
  const row=await db.from("inquiries").select("id,status").eq("id",inquiryId).eq("client_id",id).maybeSingle();
  if (row.error||!row.data) notFound();
  return {db,row:row.data};
}
export async function changeInternalStatus(inquiryId:string,expected:string,form:FormData){
  const {db,row}=await scope(inquiryId);
  const status=form.get("status");
  const url="/connect-internal/"+inquiryId;
  if (typeof status!=="string" || !["new","contacted","closed"].includes(status) || row.status!==expected)
    redirect(url+"?issue=changed");
  const result=await db.rpc("crm_inquiry_set_status",{p_inquiry:inquiryId,p_status:status,p_expected:expected});
  redirect(url+(result.error?"?issue=save":""));
}
export async function addInternalNote(inquiryId:string,form:FormData){
  const {db}=await scope(inquiryId);
  const url="/connect-internal/"+inquiryId;
  const note=form.get("note");
  if (typeof note!=="string"||!note.trim()||note.trim().length>5000) redirect(url+"?issue=validation");
  const result=await db.rpc("crm_inquiry_add_note",{p_inquiry:inquiryId,p_body:note.trim()});
  redirect(url+(result.error?"?issue=save":""));
}
