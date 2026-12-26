type Media = { id: string; storage_path: string; content_hash: string };
export type Placement = {
  id: string;
  day: string;
  format: "reel" | "facebook_still" | "gbp_still";
  topic: string;
  post: string | null;
  brand: string | null;
  caption: string;
  keyword: string;
  service: string;
  intent: string;
  cta: string | null;
  url: string | null;
  target: string | null;
  feedback: string | null;
  account: { name: string; target: string } | null;
  review: string;
  delivery: string;
  live: string | null;
  external: string | null;
  issue: string | null;
  pin: string;
  grade: number | null;
  check_id: string | null;
  evidence: string | null;
  publish_at: string;
  scheduled: string | null;
  media: { reel?: Media; assets: Media[]; creative?: Media[] } | null;
  preview?: string;
};
export type CalendarData = {
  eligible: boolean;
  enabled: boolean;
  owner: boolean;
  start: string;
  rows: Placement[];
};
export const formats = { facebook_still: "Facebook still", reel: "Facebook Reel", gbp_still: "GBP still" };
export function reviewedFile(row: Placement) {
  return row.media?.reel ?? row.media?.creative?.[0] ?? row.media?.assets?.[0];
}
export function canSelect(row: Placement) {
  return !!(
    row.post &&
    row.pin &&
    row.preview &&
    !row.issue &&
    row.grade !== null &&
    row.grade >= 85 &&
    ["in_review", "approved"].includes(row.review) &&
    row.delivery === "not_scheduled" &&
    (row.format === "reel" ? row.media?.reel : !row.media?.reel)
  );
}
export function decision(row: Placement) {
  return { id: row.id, pin: row.pin, check_id: row.check_id };
}
