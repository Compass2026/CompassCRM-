import { locationResource } from "./gbp.ts";
import type { Binding } from "./facebook.ts";
import type { ZernioPublisher } from "./zernio.ts";

type Entry = {
  accountId?: string | { _id?: string };
  platform?: string;
  status?: string;
  scheduledFor?: string;
  publishedAt?: string;
  platformSpecificData?: { locationId?: string; pageId?: string };
};
type Row = { _id?: string; platforms?: Entry[]; scheduledFor?: string; publishedAt?: string; status?: string };
type Page = { posts?: Row[]; pagination?: { pages?: number; total?: number; page?: number } };
const central = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });
const unreadable = "Cannot verify the existing Zernio calendar. Reconcile before sending.";

// Independent provider schedules have no Compass publish key. Check the bound
// destination and Central date before any upload or claim. An ambiguous result
// never becomes permission to publish. Keep uncertain retry handling separate.
export type PilotWindow = { day: string; due: string; account: string; location: string; receipts: string[] };

export async function pilotConflict(
  z: ZernioPublisher, b: Binding, slot: PilotWindow | null, now: number,
): Promise<string | null> {
  if (!slot || b.platform !== "google_business" || !slot.day || !Array.isArray(slot.receipts) ||
      slot.account !== b.publish_account_id || slot.location !== b.publish_page_id ||
      slot.receipts.length > 2 || !slot.receipts.every(id => typeof id === "string" && id.length > 0))
    return unreadable;
  const due = Date.parse(slot.due);
  if (!Number.isFinite(due) || !Number.isFinite(now) || central.format(new Date(due)) !== slot.day ||
      now < due || now >= due + 30 * 60_000) return "Outside the approved pilot window.";
  return providerConflict(z, b, slot.day, { ids: slot.receipts, now });
}

export async function providerConflict(z: ZernioPublisher, b: Binding, day: string,
  prior?: { ids: string[]; now: number }): Promise<string | null> {
  const time = Date.parse(day + "T00:00:00Z");
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== day ||
    !b.publish_account_id ||
    !b.publish_page_id
  )
    return unreadable;
  const date = (offset: number) => new Date(time + offset * 86400000).toISOString().slice(0, 10);
  const platform = b.platform === "facebook" ? "facebook" : "googlebusiness";
  let seen = 0;
  let expected: number | undefined;
  let pages: number | undefined;
  for (let page = 1; page <= 10; page++) {
    const answer = await z.calendar(date(-1), date(2), page);
    const data = answer.json as Page | null;
    if (!answer.ok || !Array.isArray(data?.posts)) return unreadable;
    const info = data.pagination;
    if (
      !info ||
      !Number.isInteger(info.pages) ||
      !Number.isInteger(info.total) ||
      info.pages! < 0 ||
      info.total! < 0 ||
      (info.page !== undefined && info.page !== page) ||
      (page > 1 && (info.total !== expected || info.pages !== pages)) ||
      (info.pages === 0 && info.total !== 0)
    )
      return unreadable;
    expected = info.total;
    pages = info.pages;
    seen += data.posts.length;
    for (const row of data.posts) {
      if (!row || !Array.isArray(row.platforms) || !row.platforms.length) return unreadable;
      if (["draft", "cancelled", "canceled", "deleted"].includes(row.status ?? "")) continue;
      for (const entry of row.platforms) {
        if (!entry?.platform) return unreadable;
        if (entry.platform !== platform) continue;
        const id = typeof entry.accountId === "string" ? entry.accountId : entry.accountId?._id;
        if (!id) return unreadable;
        const raw =
          platform === "facebook"
            ? entry.platformSpecificData?.pageId
            : entry.platformSpecificData?.locationId;
        if (raw != null && (typeof raw !== "string" || !raw.trim())) return unreadable;
        const target = platform === "googlebusiness" && raw ? locationResource(raw) : raw;
        if (raw && !target) return unreadable;
        if (id !== b.publish_account_id && (!target || target !== b.publish_page_id)) continue;
        if (target && target !== b.publish_page_id) continue;
        // A cross-post can have a separate schedule on each platform.
        const dates = [entry.scheduledFor, entry.publishedAt, row.scheduledFor, row.publishedAt].filter(
          (s): s is string => s != null,
        );
        if (
          !dates.length ||
          dates.some(
            (s) => typeof s !== "string" || !/(Z|[+-]\d\d:\d\d)$/i.test(s) || !Number.isFinite(Date.parse(s)),
          )
        )
          return unreadable;
        if (prior && !target) return unreadable;
        if (prior && dates.some(s => Math.abs(Date.parse(s) - prior.now) < 14_400_000))
          return "Another booking is within four hours of this pilot window.";
        if (prior && row._id && prior.ids.includes(row._id) && id === b.publish_account_id &&
            target === b.publish_page_id && entry.status === "published" && entry.publishedAt &&
            dates.every(s => Date.parse(s) <= prior.now - 14_400_000)) continue;
        if (dates.some((s) => central.format(new Date(s)) === day)) {
          return "A Zernio post already occupies this destination and date. Reconcile the existing post first.";
        }
      }
    }
    if (page >= info.pages!) return seen !== info.total ? unreadable : null;
  }
  return unreadable;
}
