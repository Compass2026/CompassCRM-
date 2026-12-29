import { businessDay, CONNECT_LEGACY_TIMEZONE, connectTimeZone } from "./connect-business-time.ts";

export type Article = { title: string; url: string; date: string; site: string; image?: string };

// The database decides membership. Missing or incompatible projections keep
// the ordinary portal. Never use a browser parameter to opt into the pilot.
export function connectArticles(value: unknown): Article[] | null {
  if (!Array.isArray(value)) return null;
  const articles: Article[] = [];
  for (const item of value) {
    if (!item || typeof item.title !== "string" || typeof item.url !== "string" ||
        typeof item.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) ||
        !/^https:\/\/[a-zA-Z0-9.-]+\/[a-zA-Z0-9_./%-]+$/.test(item.url)) continue;
    try {
      const site = new URL(item.url).hostname.replace(/^www\./, "");
      const image = typeof item.image === "string" && /^\/blog\/images\/[a-zA-Z0-9_-]+\.(webp|png|jpe?g)$/.test(item.image)
        ? new URL(item.image, item.url).href : null;
      articles.push({ title: item.title, date: item.date, url: item.url, site, ...(image ? {image} : {}) });
    } catch { continue; }
  }
  return articles;
}

export function monthKey(time: number, timeZone = CONNECT_LEGACY_TIMEZONE) {
  return businessDay(time, timeZone).slice(0, 7);
}

export function monthLabel(key: string, timeZone = CONNECT_LEGACY_TIMEZONE) {
  const valid = connectTimeZone(timeZone);
  if (!valid) throw new RangeError("Invalid business timezone");
  return new Date(key + "-01T12:00:00Z").toLocaleDateString("en-US", {
    month: "long", year: "numeric", timeZone: valid,
  });
}

type Entry = { received_at: string; status: string };
export function monthRows<T extends Entry>(rows: T[], month: string, now: number, timeZone = CONNECT_LEGACY_TIMEZONE) {
  return rows.filter(row => {
    const at = Date.parse(row.received_at);
    return at <= now && monthKey(at, timeZone) === month;
  });
}

export function reviewQueue<T extends Entry>(rows: T[]) {
  return rows.filter(row => row.status === "new")
    .sort((a,b) => Date.parse(b.received_at) - Date.parse(a.received_at)).slice(0,4);
}
