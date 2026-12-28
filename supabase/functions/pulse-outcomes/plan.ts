// Separate, read-only Compass own-post evidence. Never feeds the style analyzer.
export const PULSE_SCOPE = Object.freeze({
  clientId: "102d3b20-2795-44ae-bd64-d1e43916291c",
  accountId: "6ac6efe9621dc76465184742",
  profileId: "6ac6eda7bd7b04ca7d47f52b",
  pageId: "103977857788955",
});
export const METRICS = ["impressions", "reach", "likes", "comments", "shares", "clicks", "views"] as const;
export const READ_SECRET = "ZERNIO_READ_API_KEY";
export const LIMIT = 10;
type Obj = Record<string, unknown>;
export interface Binding {
  id: string; client_id: string; platform: string; external_account_id: string | null;
  publish_provider: string | null; publish_account_id: string | null; publish_page_id: string | null;
}
export interface Post {
  id: string; social_account_id: string | null; client_id: string; platform: string;
  review_status: string; publish_status: string; approved_hash: string | null;
  external_post_id: string | null; published_url: string | null; published_at: string | null; post_type: string;
}
export interface Receipt { provider_post_id: string | null; target_account_id: string | null; transport: string; outcome: string; }
export interface Store {
  isAdmin(jwt: string): Promise<boolean>;
  binding(): Promise<Binding[]>;
  posts(bindingId: string): Promise<Post[]>;
  receipts(postId: string): Promise<Receipt[]>;
  readKey(): Promise<string | null>;
}
export function obj(x: unknown): Obj { return x && typeof x === "object" && !Array.isArray(x) ? x as Obj : {}; }
function list(x: unknown): Obj[] { return Array.isArray(x) ? x.map(obj) : []; }
function numericId(x: unknown): string | null { return typeof x === "string" && /^\d+$/.test(x) ? x : null; }
function rootId(x: unknown): x is string { return typeof x === "string" && /^[a-f0-9]{24}$/.test(x); }

export function pageInPostId(id: unknown): string | null {
  return typeof id === "string" ? id.match(/^(\d+)_\d+$/)?.[1] ?? null : null;
}
export function pageInUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || !["www.facebook.com", "facebook.com", "m.facebook.com"].includes(u.hostname) || u.username || u.password || u.port) return null;
    const path = u.pathname.match(/^\/(\d+)\/(?:posts|videos)\/\d+\/?$/) ?? u.pathname.match(/^\/(\d+)_\d+\/?$/);
    const story = ["/story.php", "/permalink.php"].includes(u.pathname) && numericId(u.searchParams.get("story_fbid")) ? numericId(u.searchParams.get("id")) : null;
    return path?.[1] ?? story;
  } catch { return null; }
}
export function verifiedNative(id: unknown, url: unknown): boolean {
  // At least one independently page-bearing identifier, and no contradiction.
  const a = pageInPostId(id), b = pageInUrl(url);
  if (typeof id !== "string" || !/^(?:\d+_)?\d+$/.test(id) || typeof url !== "string") return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || !["www.facebook.com", "facebook.com", "m.facebook.com"].includes(u.hostname) || u.username || u.password || u.port) return false;
    const linkNative = u.pathname.match(/^\/\d+\/(?:posts|videos)\/(\d+)\/?$/)?.[1] ?? u.pathname.match(/^\/\d+_(\d+)\/?$/)?.[1] ??
      (["/story.php", "/permalink.php"].includes(u.pathname) ? u.searchParams.get("story_fbid") : null);
    if (linkNative && linkNative !== id.split("_").pop()) return false;
  } catch { return false; }
  return (a === PULSE_SCOPE.pageId || b === PULSE_SCOPE.pageId) && (!a || a === PULSE_SCOPE.pageId) && (!b || b === PULSE_SCOPE.pageId);
}
export function bindingMatches(b: Binding): boolean {
  return b.client_id === PULSE_SCOPE.clientId && b.platform === "facebook" &&
    b.publish_provider === "zernio" && b.publish_account_id === PULSE_SCOPE.accountId &&
    b.external_account_id === PULSE_SCOPE.pageId && b.publish_page_id === PULSE_SCOPE.pageId;
}
export function accountMatches(account: unknown, destinations: unknown): boolean {
  const a = obj(account), d = obj(destinations);
  const pages = list(d.data).filter(x => x.kind === "page" && x.isDefault === true);
  const id = typeof a.platformUserId === "string" ? a.platformUserId : "";
  // A user-level ID alone is not Page evidence. Where the provider claims a
  // Page-qualified identity, it must agree with the stored default Page.
  const claimedPage = id.match(/:page:(\d+)$/)?.[1];
  return a.id === PULSE_SCOPE.accountId && a.profileId === PULSE_SCOPE.profileId && a.platform === "facebook" &&
    (id === PULSE_SCOPE.pageId || claimedPage === PULSE_SCOPE.pageId) &&
    obj(d.pagination).hasMore === false && pages.length === 1 && pages[0].id === PULSE_SCOPE.pageId;
}
export function receiptId(p: Post, b: Binding, receipts: Receipt[]): string | null {
  if (p.client_id !== b.client_id || p.social_account_id !== b.id || p.platform !== "facebook" ||
      p.review_status !== "approved" || !p.approved_hash || p.publish_status !== "published" ||
      !p.external_post_id || !verifiedNative(p.external_post_id, p.published_url) || !p.published_at) return null;
  // Multiple successful but disagreeing provider receipts are ambiguous.
  const ids = new Set(receipts.filter(r => r.transport === "zernio" && r.target_account_id === PULSE_SCOPE.accountId &&
    ["published", "reconciled"].includes(r.outcome)).map(r => r.provider_post_id));
  const only = [...ids][0];
  return ids.size === 1 && rootId(only) ? only : null;
}
export function mapSnapshot(p: Post, providerId: string, response: unknown, checkedAt: Date) {
  const r = obj(response), meta = obj(r.meta), pagination = obj(r.pagination);
  if (meta.granularity !== "total" || meta.entity !== "posts" || meta.stale !== false ||
      pagination.hasMore !== false || (Array.isArray(meta.syncRequestedAccountIds) && meta.syncRequestedAccountIds.length > 0))
    return { status: "unusable_provider_response" as const };
  const rows = list(r.data).filter(x => x.postId === providerId && x.accountId === PULSE_SCOPE.accountId);
  if (rows.length !== 1) return { status: "missing_or_ambiguous_target" as const };
  const x = rows[0];
  if (x.profileId !== PULSE_SCOPE.profileId || x.platform !== "facebook" || x.platformPostId !== p.external_post_id ||
      !verifiedNative(x.platformPostId, x.platformPostUrl))
    return { status: "native_identity_mismatch" as const };
  if (x.isOwner !== true || x.isAd !== false) return { status: "ownership_or_ad_unproven" as const };
  if (x.syncStatus !== "synced") return { status: "not_synced" as const };
  const pub = typeof x.publishedAt === "string" ? Date.parse(x.publishedAt) : NaN;
  const snap = typeof x.lastSyncedAt === "string" ? Date.parse(x.lastSyncedAt) : NaN;
  const crm = Date.parse(p.published_at ?? "");
  if (![pub, snap, crm].every(Number.isFinite) || snap < pub || snap > checkedAt.getTime() ||
      Math.abs(crm - pub) > 10 * 60_000)
    return { status: "invalid_snapshot_time" as const };
  const m = obj(x.metrics);
  const metrics = Object.fromEntries(METRICS.map(k => {
    const v = m[k];
    return [k, typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null];
  }));
  if (Object.values(metrics).every(v => v === null)) return { status: "no_metrics_reported" as const };
  return {
    status: "candidate" as const, providerId, platformPostId: p.external_post_id,
    publishedAt: new Date(pub).toISOString(), capturedAt: new Date(snap).toISOString(),
    ageHours: (snap - pub) / 3_600_000, format: p.post_type, metrics,
  };
}
