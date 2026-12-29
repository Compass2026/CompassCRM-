import type { EventRow, InquiryRow, NoteRow } from "./inquiries-data";
import { businessDay, CONNECT_LEGACY_TIMEZONE } from "./connect-business-time.ts";

export type Followup = { revision: number; action: "scheduled"|"rescheduled"|"completed"; due: string; task: string };
export type Activity = { at: string; label: string; detail: string };

export function centralDay(now: number, timeZone = CONNECT_LEGACY_TIMEZONE) {
  return businessDay(now, timeZone);
}

export function dueLabel(due: string, today: string) {
  if (due === today) return "Today";
  const date = new Date(due + "T12:00:00Z").toLocaleDateString("en-US", {
    month:"short", day:"numeric", year:"numeric", timeZone:"UTC",
  });
  return due < today ? "Overdue · " + date : date;
}

export function reminders(rows: InquiryRow[]) {
  return rows.filter((row): row is InquiryRow & {connect_followup: Followup} =>
    row.status !== "closed" && !!row.connect_followup && row.connect_followup.action !== "completed")
    .sort((a,b) => a.connect_followup.due.localeCompare(b.connect_followup.due) ||
      a.received_at.localeCompare(b.received_at));
}

// Repeated contact information is a review hint, never a merge instruction.
export function repeatIds(rows: InquiryRow[]) {
  const first = new Map<string,string>();
  const matches = new Set<string>();
  for (const row of rows) {
    for (const [type, value] of [["email", row.email?.trim().toLowerCase()], ["phone", row.phone_e164]]) {
      if (!value) continue;
      // Contact identity is tenant-scoped even when an operator has a mixed list.
      const key = JSON.stringify([row.client_id, type, value]);
      const other = first.get(key);
      if (other && other !== row.id) {
        matches.add(row.id);
        matches.add(other);
      } else first.set(key, row.id);
    }
  }
  return matches;
}

export function leadHistory(lead: InquiryRow, notes: NoteRow[], events: EventRow[]): Activity[] {
  const items = [...(lead.connect_activity ?? [])];
  for (const note of notes) items.push({
    at: note.created_at, label: "Note · " + (note.author_name || "Team"), detail: note.body,
  });
  for (const e of events) {
    if (e.kind !== "status_changed") continue;
    items.push({ at:e.created_at, label:"Status changed", detail:
      [e.from_status, e.to_status].filter(Boolean).join(" → ") + (e.actor_name ? " · " + e.actor_name : "") });
  }
  items.push({ at:lead.received_at, label:"Inquiry received", detail:lead.service_type || lead.name });
  return items.sort((a,b) => Date.parse(b.at)-Date.parse(a.at));
}

export const PAGE_SIZE = 25;
export function pageOf<T>(all:T[], requested:number) {
  const last = Math.max(1, Math.ceil(all.length/PAGE_SIZE));
  const page = Math.min(Math.max(requested,1), last);
  return { page, last, items:all.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE) };
}

export type TextItem = { direction:string; created_at:string; provider_status:string };
export type CallItem = { direction:string; created_at:string; status:string; duration:number|null };
export type EmailItem = { status:string; delivery_status?:string|null; message_at:string };

export function textEvents(messages:TextItem[], since:string): Activity[] {
  return messages.filter(m => Date.parse(m.created_at)>=Date.parse(since)).map(m => ({
    at:m.created_at, label:m.direction==="inbound"?"Incoming text":"Outgoing text",
    detail:(m.provider_status || "Status unavailable") + " · Shared phone history",
  }));
}
export function callEvents(calls:CallItem[]): Activity[] {
  return calls.filter(c => c.status !== "prepared").map(c => ({
    at:c.created_at, label:c.direction==="inbound"?"Incoming call":"Outgoing call",
    detail:c.status + (c.duration == null ? "" : " · " + c.duration + " sec"),
  }));
}
export function mailEvents(messages:EmailItem[]): Activity[] {
  return messages.map(m => ({
    at:m.message_at, label:m.status==="received"?"Incoming email":"Outgoing email",
    detail:m.delivery_status ?? m.status,
  }));
}

export function matchingContacts(lead:InquiryRow, rows:InquiryRow[]) {
  const email=lead.email?.trim().toLowerCase();
  return rows.filter(r=>r.id!==lead.id && r.client_id===lead.client_id &&
    ((!!email && email===r.email?.trim().toLowerCase()) ||
      (!!lead.phone_e164 && lead.phone_e164===r.phone_e164)));
}
