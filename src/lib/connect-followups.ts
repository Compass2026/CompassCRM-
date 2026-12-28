import type { EventRow, InquiryRow, NoteRow } from "./inquiries-data";

export type Followup = { revision: number; action: "scheduled"|"rescheduled"|"completed"; due: string; task: string };
export type Activity = { at: string; label: string; detail: string };

export function centralDay(now: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone:"America/Chicago", year:"numeric", month:"2-digit", day:"2-digit",
  }).formatToParts(now);
  return ["year","month","day"].map(k => parts.find(p => p.type === k)?.value).join("-");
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
    for (const key of [row.email?.trim().toLowerCase(), row.phone_e164]) {
      if (!key) continue;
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
