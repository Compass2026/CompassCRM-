import type { Binding } from "./facebook.ts";
import type { ZernioPublisher } from "./zernio.ts";

type Entry = {
  accountId?: string | { _id?: string };
  platform?: string;
  status?: string;
  platformSpecificData?: { locationId?: string; pageId?: string };
};
type Row = { platforms?: Entry[]; scheduledFor?: string; publishedAt?: string; status?: string };
type Page = { posts?: Row[]; pagination?: { pages?: number; total?: number; page?: number } };
const central = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });
const unreadable = "Cannot verify the existing Zernio calendar. Reconcile before sending.";

// Independent provider schedules have no Compass publish key. Check the bound
// destination and Central date before any upload or claim. An ambiguous result
// never becomes permission to publish. Keep uncertain retry handling separate.
export async function providerConflict(z: ZernioPublisher, b: Binding, day: string): Promise<string | null> {
  const time = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(time)) return unreadable;
  const date = (offset: number) => new Date(time + offset * 86400000).toISOString().slice(0, 10);
  const platform = b.platform === "facebook" ? "facebook" : "googlebusiness";
  let seen = 0;
  for (let page = 1; page <= 10; page++) {
    const answer = await z.calendar(date(-1), date(2), page);
    const data = answer.json as Page | null;
    if (!answer.ok || !Array.isArray(data?.posts)) return unreadable;
    const info = data.pagination;
    if (!info || !Number.isInteger(info.pages) || (info.page !== undefined && info.page !== page))
      return unreadable;
    seen += data.posts.length;
    for (const row of data.posts) {
      if (!row || !Array.isArray(row.platforms)) return unreadable;
      if (["draft", "cancelled", "canceled", "deleted"].includes(row.status ?? "")) continue;
      for (const entry of row.platforms) {
        if (!entry?.platform) return unreadable;
        if (entry.platform !== platform) continue;
        const id = typeof entry.accountId === "string" ? entry.accountId : entry.accountId?._id;
        if (!id) return unreadable;
        const target =
          platform === "facebook" ? entry.platformSpecificData?.pageId : entry.platformSpecificData?.locationId;
        if (id !== b.publish_account_id && (!target || target !== b.publish_page_id)) continue;
        if (target && target !== b.publish_page_id) continue;
        const dates = [row.scheduledFor, row.publishedAt].filter((s): s is string => !!s);
        if (!dates.length || dates.some((s) => !Number.isFinite(Date.parse(s)))) return unreadable;
        if (dates.some((s) => central.format(new Date(s)) === day)) {
          return "A Zernio post already occupies this destination and date. Reconcile the existing post first.";
        }
      }
    }
    if (page >= info.pages!) return info.total !== undefined && seen !== info.total ? unreadable : null;
  }
  return unreadable;
}
