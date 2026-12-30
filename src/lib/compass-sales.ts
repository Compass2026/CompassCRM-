import type { DeepAuditEvidence } from "./architect-deep-audit";
import { readCadenceFields,readPublicWebsiteFields,type CadenceEvidence,type PublicWebsiteReview } from "./architect-scorecard.ts";
export const salesStages = [
  "discovered", "qualified", "outreach_approved", "contacted", "responded",
  "meeting_booked", "proposal", "won", "lost",
] as const;
export type CompassSalesStage = (typeof salesStages)[number];
export const salesStageNames: Record<CompassSalesStage, string> = {
  discovered: "Discovered", qualified: "Qualified", outreach_approved: "Outreach approved",
  contacted: "Contacted", responded: "Responded", meeting_booked: "Meeting booked",
  proposal: "Proposal", won: "Won", lost: "Lost",
};
export type ConflictStatus = "unchecked" | "clear" | "blocked";
export const architectStatuses = ["not_started","draft","ready_for_sales","needs_update"] as const;
export type ArchitectStatus = (typeof architectStatuses)[number];
export const architectStatusNames: Record<ArchitectStatus,string> = {
  not_started:"Not started", draft:"Draft", ready_for_sales:"Ready for sales", needs_update:"Needs update",
};

export type CompassSalesWrite = {
  name: string; industry: string; city: string; state: string; website_url: string | null;
  source_url: string; evidence_url: string | null; evidence_note: string; researched_on: string;
  contact_name: string | null; contact_role: string | null; business_email: string | null;
  business_phone: string | null; contact_source_url: string | null;
  fit_score: number | null; fit_note: string | null; conflict_status: ConflictStatus; conflict_note: string | null;
  architect_status: ArchitectStatus; architect_date: string | null; architect_summary: string | null;
  architect_result_url: string | null; architect_evidence_url: string | null;
  architect_cadence?: CadenceEvidence;
  architect_website_review?: PublicWebsiteReview|null;
  next_owner: string; next_action: string; due_on: string | null; deal_value_cents: number | null;
  last_change_note: string;
};
export type CompassSalesProspect = CompassSalesWrite & {
  architect_deep_audit?: DeepAuditEvidence;
  id: string; stage: CompassSalesStage; business_key: string; website_host: string | null; search_text: string;
  suppression_reason: string | null; suppressed_at: string | null;
  created_by: string; updated_by: string; created_at: string; updated_at: string; revision: number;
};

export function isSalesStage(value: string): value is CompassSalesStage {
  return salesStages.some(stage => stage === value);
}
export function allowedStages(stage: CompassSalesStage): CompassSalesStage[] {
  const i = salesStages.indexOf(stage);
  return stage === "won" || stage === "lost" ? [stage] : [stage, salesStages[i+1]!, "lost"];
}
export function validPublicUrl(value: string | null): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return /^https?:\/\/[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^\s]*)?$/.test(value)
      && value.length <= 2048 && !url.username && !url.password && !url.port && url.hostname.includes(".");
  } catch { return false; }
}
export function centralDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return ["year","month","day"].map(k => parts.find(p => p.type === k)?.value).join("-");
}
function day(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export function money(cents: number | null): string {
  return cents === null ? "Not estimated" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function readSalesForm(form: FormData, current?: CompassSalesProspect, today = centralDate()):
  { row: CompassSalesWrite; stage: CompassSalesStage; suppression_reason: string | null } | { error: string } {
  const text = (key: string) => {
    const value = form.get(key); return typeof value === "string" ? value.trim() : "";
  };
  const optional = (key: string) => text(key) || null;
  const stageText = current ? text("stage") : "discovered";
  const suppress = current?.suppression_reason ?? (current ? optional("suppression_reason") : null);
  if (!isSalesStage(stageText) || (current && !allowedStages(current.stage).includes(stageText)))
    return { error: "Record only the next factual stage or a loss." };
  const stage = suppress ? (current?.stage === "won" ? "won" : "lost") : stageText;
  const conflict = text("conflict_status");
  if (conflict !== "unchecked" && conflict !== "clear" && conflict !== "blocked") return { error: "Choose a conflict screening status." };
  const auditStatus=text("architect_status")||"not_started";
  if(!architectStatuses.some(s=>s===auditStatus)) return {error:"Choose a valid Architect audit status."};
  const scored = text("fit_score");
  if (scored && (!/^\d{1,3}$/.test(scored) || Number(scored) > 100)) return { error: "Fit score must be 0–100, or leave unknown." };
  const amount = text("deal_value");
  if (amount && !/^\d{1,9}(\.\d{1,2})?$/.test(amount)) return { error: "Deal value must be a dollar amount, or leave unknown." };
  const cents = amount ? Math.round(Number(amount) * 100) : null;
  const row: CompassSalesWrite = {
    name: text("name"), industry: text("industry"), city: text("city"), state: text("state"),
    website_url: optional("website_url"), source_url: text("source_url"), evidence_url: optional("evidence_url"),
    evidence_note: text("evidence_note"), researched_on: text("researched_on"),
    contact_name: optional("contact_name"), contact_role: optional("contact_role"),
    business_email: optional("business_email"), business_phone: optional("business_phone"), contact_source_url: optional("contact_source_url"),
    fit_score: scored ? Number(scored) : null, fit_note: optional("fit_note"),
    conflict_status: conflict, conflict_note: optional("conflict_note"),
    architect_status: auditStatus as ArchitectStatus, architect_date: optional("architect_date"),
    architect_summary: optional("architect_summary"), architect_result_url: optional("architect_result_url"),
    architect_evidence_url: optional("architect_evidence_url"),
    next_owner: text("next_owner"), next_action: suppress ? "" : text("next_action"),
    due_on: suppress ? null : optional("due_on"), deal_value_cents: cents, last_change_note: text("last_change_note"),
  };
  for (const [value, max, name] of [
    [row.name, 200, "Business"], [row.industry,120,"Industry"], [row.city,120,"City"], [row.state,80,"State"],
    [row.evidence_note,3000,"Research evidence"], [row.next_owner,100,"Next owner"], [row.last_change_note,2000,"Change note"],
  ] as const) if (!value || value.length > max) return {error: name + " is required and must be within the character limit."};
  if (![row.name,row.city,row.state].every(v=>/[a-z0-9]/i.test(v))) return {error:"Enter a usable business identity and market."};
  if (!row.source_url || ![row.website_url,row.source_url,row.evidence_url,row.contact_source_url].every(validPublicUrl))
    return {error:"Provide a public http(s) source and valid public links, without credentials."};
  if ([row.architect_result_url,row.architect_evidence_url].some(url=>url && (!url.startsWith("https://")||!validPublicUrl(url)))) return {error:"Architect evidence and result links must be authorized HTTPS URLs."};
  // Old clients and batch imports omit the marker: retain existing structured
  // evidence rather than implicitly replacing it with unknown values.
  if(form.get("cadence_edit")==="v1"){
    const checkedCadence=readCadenceFields(form,today,row.architect_date);
    if("error" in checkedCadence)return checkedCadence;
    if(row.architect_status==="not_started"&&Object.keys(checkedCadence.evidence).length)return {error:"Begin the Architect draft before recording cadence evidence."};
    row.architect_cadence=checkedCadence.evidence;
  }
  if(form.get("website_review_edit")==="v1"){
    const checkedWebsite=readPublicWebsiteFields(form,today,row.architect_date);
    if("error" in checkedWebsite)return checkedWebsite;
    if(row.architect_status==="not_started"&&checkedWebsite.review)return {error:"Begin an Architect audit before saving a website grade."};
    row.architect_website_review=checkedWebsite.review;
  }
  const auditDetails=[row.architect_summary,row.architect_date,row.architect_result_url,row.architect_evidence_url];
  if(row.architect_status==="not_started"&&auditDetails.some(Boolean)) return {error:"Choose Draft or Ready for sales when saving an audit."};
  if(row.architect_status!=="not_started"&&(!row.architect_summary||!row.architect_date||!day(row.architect_date)||row.architect_date>today))
    return {error:"Architect audit needs a factual summary and valid check date."};
  if(row.architect_status==="ready_for_sales"&&!row.architect_result_url) return {error:"Link the reviewed audit result before marking it ready for sales."};
  if((row.architect_summary?.length??0)>4000) return {error:"Architect summary is too long; link the complete audit result."};
  if (!day(row.researched_on) || row.researched_on > today || (row.due_on && !day(row.due_on))) return {error:"Enter a valid research date (not in the future) and optional follow-up date."};
  if ([row.contact_name,row.contact_role,row.business_email,row.business_phone].some(Boolean) && !row.contact_source_url)
    return {error:"Published contact details need their public source URL."};
  if (row.business_email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.business_email) || row.business_email.length>254)) return {error:"Enter the published business email address."};
  if ((row.fit_score === null) !== (row.fit_note === null)) return {error:"A fit score must include its reasoning; leave both blank if unknown."};
  if (conflict !== "unchecked" && !row.conflict_note) return {error:"Record the conflict screening basis, without exposing other-company records."};
  if (!["won","lost"].includes(stage) && !row.next_action) return {error:"An open prospect needs a concrete next action."};
  if (!["discovered","lost","won"].includes(stage) && (row.fit_score === null || row.fit_score < 80 || conflict !== "clear"))
    return {error:"Qualification requires a score of at least 80 and a clear conflict check."};
  if (["outreach_approved","contacted","responded","meeting_booked","proposal","won"].includes(stage) &&
    (!row.contact_source_url || (!row.business_email && !row.business_phone)))
    return {error:"Outreach approval and progress require a sourced public business contact channel."};
  if (current && row.last_change_note === current.last_change_note) return {error:"Record a new change note rather than reusing the prior one."};
  if (row.next_action.length>1000 || (suppress?.length??0)>1000 || (row.fit_note?.length??0)>2000 ||
    (row.conflict_note?.length??0)>1000 || (row.contact_name?.length??0)>120 || (row.contact_role?.length??0)>120 ||
    (row.business_phone?.length??0)>40 || (cents !== null && cents>99999999999))
    return {error:"One or more fields exceed the allowed length or amount."};
  return {row,stage,suppression_reason:suppress};
}

export const batchFields = [
  "name","industry","city","state","website_url","source_url","evidence_url","evidence_note","researched_on",
  "contact_name","contact_role","business_email","business_phone","contact_source_url","fit_score","fit_note",
  "conflict_status","conflict_note","next_owner","next_action","due_on","deal_value","last_change_note",
] as const;
export function readSalesBatch(raw: string, today = centralDate()): {rows:CompassSalesWrite[]} | {error:string} {
  if(!raw || raw.length>250000) return {error:"Paste a JSON array of 1–20 prospects (within the size limit)."};
  let parsed:unknown;
  try { parsed=JSON.parse(raw); } catch { return {error:"The pasted text is not valid JSON."}; }
  if(!Array.isArray(parsed)||!parsed.length||parsed.length>20) return {error:"Provide 1–20 prospect records per batch."};
  const rows:CompassSalesWrite[]=[];
  for(const [index,item] of parsed.entries()) {
    if(!item || typeof item!=="object" || Array.isArray(item)) return {error:"Row "+(index+1)+": expected a record."};
    if(Object.keys(item).some(key=>!batchFields.some(k=>k===key))) return {error:"Row "+(index+1)+": unsupported field. Use the listed intake fields only."};
    const form=new FormData();
    form.set("next_owner","Scout");
    form.set("conflict_status","unchecked");
    for(const [key,value] of Object.entries(item)) {
      if(value===null) continue;
      if(typeof value!=="string" && typeof value!=="number") return {error:"Row "+(index+1)+": fields must be text, numbers or null."};
      form.set(key,String(value));
    }
    const checked=readSalesForm(form,undefined,today);
    if("error" in checked) return {error:"Row "+(index+1)+": "+checked.error};
    rows.push(checked.row);
  }
  return {rows};
}

export const salesStageColors: Record<CompassSalesStage,string> = {
  discovered:"bg-sky-100 text-sky-950 border-sky-300",
  qualified:"bg-indigo-100 text-indigo-950 border-indigo-300",
  outreach_approved:"bg-orange-100 text-orange-950 border-orange-300",
  contacted:"bg-teal-100 text-teal-950 border-teal-300",
  responded:"bg-violet-100 text-violet-950 border-violet-300",
  meeting_booked:"bg-blue-100 text-blue-950 border-blue-300",
  proposal:"bg-amber-100 text-amber-950 border-amber-300",
  won:"bg-emerald-100 text-emerald-950 border-emerald-300",
  lost:"bg-rose-100 text-rose-950 border-rose-300",
};
