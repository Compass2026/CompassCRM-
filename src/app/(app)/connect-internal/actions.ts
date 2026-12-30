"use server";
import { redirect } from "next/navigation";
import { requireHostedPilot, hostedBaseline, hostedRpc } from "@/lib/connect-hosted";
import { isUuid } from "@/lib/tasks";
const route = "/connect-internal";
function value(form: FormData, key: string) {
  const entry = form.get(key);
  return typeof entry === "string" ? entry.trim() : "";
}
export async function prepareInternalWorkspace() {
  const {db,id}=await requireHostedPilot();
  const state=await hostedBaseline(db,id);
  if (state.unavailable || state.baseline) redirect(route);
  const {error}=await hostedRpc(db,"connect_baseline_prepare",{p_client:id,p_time_zone:"America/Chicago"});
  redirect(route+(error?"?issue=prepare":""));
}
export async function saveInternalLead(requestId:string, form:FormData) {
  const {db,id}=await requireHostedPilot();
  const state=await hostedBaseline(db,id);
  if (!state.baseline?.operationsEnabled || state.unavailable || !isUuid(requestId))
    redirect(route+"?issue=unavailable");
  const {data,error}=await hostedRpc(db,"connect_baseline_manual_lead",{
    p_client:id,p_request:requestId,p_name:value(form,"name"),p_email:value(form,"email")||null,
    p_phone:value(form,"phone")||null,p_service:value(form,"service")||null,p_message:value(form,"message"),
  });
  if (error) redirect(route+"?issue="+(error.code==="40001"?"retry":error.code==="22023"?"validation":"unavailable"));
  const saved=data as {inquiry_id?:unknown}|null;
  if (!isUuid(saved?.inquiry_id)) redirect(route+"?issue=receipt");
  redirect(route+"?saved="+saved.inquiry_id);
}
