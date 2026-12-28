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

const central = new Intl.DateTimeFormat("en-US", {
  year: "numeric", month: "2-digit", timeZone: "America/Chicago",
});

export function monthKey(time: number) {
  const parts = central.formatToParts(time);
  return parts.find(p => p.type === "year")!.value + "-" +
    parts.find(p => p.type === "month")!.value;
}

export function monthLabel(key: string) {
  return new Date(key + "-01T12:00:00Z").toLocaleDateString("en-US", {
    month: "long", year: "numeric", timeZone: "America/Chicago",
  });
}

type Entry = { received_at: string; status: string };
export function monthRows<T extends Entry>(rows: T[], month: string, now: number) {
  return rows.filter(row => {
    const at = Date.parse(row.received_at);
    return at <= now && monthKey(at) === month;
  });
}

export function reviewQueue<T extends Entry>(rows: T[]) {
  return rows.filter(row => row.status === "new")
    .sort((a,b) => Date.parse(b.received_at) - Date.parse(a.received_at)).slice(0,4);
}
