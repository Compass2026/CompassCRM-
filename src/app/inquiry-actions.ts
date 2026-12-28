"use server";

// CRM Lite follow-up: status and notes on an inquiry. Called from the agency
// workspace and from the client portal. A server action is a public
// endpoint, so it checks for a signed-in user here, and the database decides
// the rest: crm_inquiry_set_status / crm_inquiry_add_note accept a Compass
// teammate, or a portal contact of the inquiry's own client while its portal
// access is on (anyone else's inquiry looks missing). Every change is written
// to the inquiry's history with who and when.

import { cents, stages, type Stage } from "@/lib/connect-sales";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/tasks";
import { isInquiryStatus, refusalCode, refusalText } from "@/lib/inquiries";

export type InquiryActionState = { ok: boolean; message: string } | null;

const SIGNED_OUT = "Your session expired. Sign in again and retry.";

// Revalidate only known inquiry screens and the team workspace review route.
function safePath(path: string): string | null {
  return /^\/workspace-preview\/[0-9a-f-]{36}$/.test(path) || /^\/clients\/[0-9a-f-]{36}\/workspace-preview$/.test(path) || /^\/portal\/inquiries(\/[0-9a-f-]{36})?$/.test(path) || /^\/clients\/[0-9a-f-]{36}\/inquiries(\/[0-9a-f-]{36})?$/.test(path)
    ? path : null;
}

async function signedIn() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user ? supabase : null;
}

function refresh(path: string) {
  const p = safePath(path);
  if (!p) return;
  revalidatePath(p);
  revalidatePath(p.replace(/\/[0-9a-f-]{36}$/, ""));
}

export async function setInquiryStatusAction(
  inquiryId: string, expected: string, next: string, path: string, _prev: InquiryActionState, _form: FormData,
): Promise<InquiryActionState> {
  if (!isUuid(inquiryId) || !isInquiryStatus(expected) || !isInquiryStatus(next)) return { ok: false, message: "Unknown inquiry or status." };
  const supabase = await signedIn();
  if (!supabase) return { ok: false, message: SIGNED_OUT };
  const { error } = await supabase.rpc("crm_inquiry_set_status", { p_inquiry: inquiryId, p_status: next, p_expected: expected });
  refresh(path);
  if (error) return { ok: false, message: refusalCode(error.message) || error.code === "42501" ? refusalText(error.message) : "That didn't save. Try again." };
  return { ok: true, message: "Saved." };
}

export async function addInquiryNoteAction(inquiryId: string, path: string, _prev: InquiryActionState, form: FormData): Promise<InquiryActionState> {
  if (!isUuid(inquiryId)) return { ok: false, message: "Unknown inquiry." };
  const body = typeof form.get("body") === "string" ? String(form.get("body")).trim() : "";
  if (!body) return { ok: false, message: "Write a note first." };
  if (body.length > 5000) return { ok: false, message: "A note is at most 5,000 characters." };
  const supabase = await signedIn();
  if (!supabase) return { ok: false, message: SIGNED_OUT };
  const { error } = await supabase.rpc("crm_inquiry_add_note", { p_inquiry: inquiryId, p_body: body });
  refresh(path);
  if (error) return { ok: false, message: refusalText(error.message) };
  return { ok: true, message: "Note added." };
}

export async function saveConnectFollowup(
  inquiryId: string, revision: number, _previous: InquiryActionState, form: FormData,
): Promise<InquiryActionState> {
  const action = String(form.get("action"));
  if (!isUuid(inquiryId) || !Number.isSafeInteger(revision) || revision < 0 ||
      !["scheduled", "rescheduled", "completed"].includes(action))
    return { ok: false, message: "Invalid follow-up." };
  const task = String(form.get("task") ?? "").trim();
  const due = String(form.get("due") ?? "");
  const done = action === "completed";
  if (!done && (!task || task.length > 160 || !/^\d{4}-\d{2}-\d{2}$/.test(due)))
    return { ok: false, message: "Enter a next step and a due date." };
  const supabase = await signedIn();
  if (!supabase) return { ok: false, message: SIGNED_OUT };
  const { error } = await supabase.rpc("crm_connect_followup", {
    p_inquiry: inquiryId, p_revision: revision, p_action: action,
    p_due: done ? null : due, p_task: done ? null : task,
  });
  if (error) return { ok: false, message: error.code === "40001" || error.code === "23505"
    ? "This follow-up changed. Refresh before editing again."
    : "Could not save. Check the due date and refresh the lead." };
  refresh("/portal/inquiries");
  return { ok: true, message: done ? "Follow-up completed." : "Follow-up saved." };
}

export async function saveConnectSale(
  id:string,revision:number,status:string,changed:string|null,_prev:InquiryActionState,form:FormData,
):Promise<InquiryActionState> {
  const stage=String(form.get("stage")) as Stage;
  const estimate=String(form.get("estimate")??"").trim();
  const agreed=cents(String(form.get("agreed")??""));
  const reason=String(form.get("reason")??"").trim();
  const outcome=String(form.get("outcome")??"");
  if(!isUuid(id)||!isInquiryStatus(status)||!Number.isSafeInteger(revision)||revision<0||!stages.includes(stage))
    return {ok:false,message:"Refresh this lead before saving."};
  if(((estimate||stage==="estimate")&&!cents(estimate))||(stage==="won"&&!agreed))
    return {ok:false,message:"Enter a positive dollar amount with up to two decimal places."};
  if(stage==="lost"&&(!reason||reason.length>200)) return {ok:false,message:"Enter a reason for the loss."};
  const closed=stage==="won"||stage==="lost";
  if(closed&&!/^\d{4}-\d{2}-\d{2}$/.test(outcome)) return {ok:false,message:"Choose the outcome date."};
  const db=await signedIn();
  if(!db) return {ok:false,message:SIGNED_OUT};
  const {error}=await db.rpc("crm_connect_sale",{
    p_inquiry:id,p_revision:revision,p_status:status,p_changed:changed,p_stage:stage,
    p_estimate:cents(estimate),p_agreed:stage==="won"?agreed:null,p_reason:stage==="lost"?reason:null,
    p_outcome:closed?outcome:null,p_distinct:form.get("distinct")==="yes",
  });
  if(error) return {ok:false,message:error.code==="40001"||error.code==="23505"
    ?"Another update was saved. Refresh this lead before editing."
    :error.message.includes("possible_duplicate")?"This contact already has a win. Refresh and confirm a separate job."
    :"Unable to save. Check the amounts and date, then refresh the lead."};
  refresh("/portal/inquiries");
  return {ok:true,message:"Sale updated."};
}

export async function saveConnectSource(
  id:string, revision:number, _prev:InquiryActionState, form:FormData,
):Promise<InquiryActionState> {
  const kind=String(form.get("kind"));
  const primary=kind==="linked"?String(form.get("primary")??""):null;
  const source=String(form.get("source")??"auto");
  if(!isUuid(id)||!Number.isSafeInteger(revision)||revision<0||
    (primary!==null&&(!isUuid(primary)||primary===id)))
    return {ok:false,message:"Check the selected lead and try again."};
  const db=await signedIn();
  if(!db) return {ok:false,message:SIGNED_OUT};
  const {error}=await db.rpc("crm_connect_source",{
    p_inquiry:id,p_revision:revision,p_kind:kind,p_primary:primary,p_source:source,
    p_evidence:source==="auto"?"auto":String(form.get("evidence")??"reviewed"),
  });
  if(error) return {ok:false,message:error.message.includes("resolve_sale_or_links")
    ?"Review this lead’s sale or linked inquiries first. Only an independent lead without an active sale can be excluded or linked."
    :"Unable to save. Refresh the lead and check your selection."};
  refresh("/portal/inquiries");
  return {ok:true,message:"Source saved."};
}
