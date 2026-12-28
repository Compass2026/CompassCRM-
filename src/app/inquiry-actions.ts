"use server";

// CRM Lite follow-up: status and notes on an inquiry. Called from the agency
// workspace and from the client portal. A server action is a public
// endpoint, so it checks for a signed-in user here, and the database decides
// the rest: crm_inquiry_set_status / crm_inquiry_add_note accept a Compass
// teammate, or a portal contact of the inquiry's own client while its portal
// access is on (anyone else's inquiry looks missing). Every change is written
// to the inquiry's history with who and when.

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
