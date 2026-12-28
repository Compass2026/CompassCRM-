// Navigator v1 stores only planning summaries and sources. Existing reporting,
// campaigns, service packages and approval gates are authoritative elsewhere.
import { agencyToday, METRICS, STATUS_LABELS } from "./reporting.ts";
import { growthSeries, type GrowthMeasurement } from "./client-growth.ts";

export type StrategyWrite = {
  client_id: string; quarter_start: string; revision: number; source_url: string;
  goal: string; research_notes: string;
  month_one: string; month_two: string; month_three: string;
  measure_plan: string; decision_notes: string;
};
export type StrategyRevision = StrategyWrite & { recorded_at: string; recorded_by: string };

const quarterPattern = /^(20\d\d|2100)-(01|04|07|10)-01$/;
export function isStrategyQuarter(value: unknown): value is string {
  return typeof value === "string" && quarterPattern.test(value);
}
export function defaultStrategyQuarter(now = agencyToday()): string {
  const year = Number(now.slice(0, 4)), month = Number(now.slice(5, 7));
  // When a quarter's final month arrives, Navigator prepares the next one.
  const quarterMonth = Math.floor((month - 1) / 3) * 3 + 1;
  if (month !== quarterMonth + 2) return quarterFrom(year, quarterMonth);
  return quarterMonth === 10 ? quarterFrom(year + 1, 1) : quarterFrom(year, quarterMonth + 3);
}
const quarterFrom = (year: number, month: number) =>
  String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-01";
export function quarterLabel(start: string): string {
  return "Q" + Math.ceil(Number(start.slice(5, 7)) / 3) + " " + start.slice(0, 4);
}
export function quarterMonths(start: string): string[] {
  const year = Number(start.slice(0, 4)), month = Number(start.slice(5, 7));
  return [0, 1, 2].map(i => new Date(Date.UTC(year, month - 1 + i, 1))
    .toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }));
}
export function strategyQuarterOptions(selected: string, recorded: string[], now = agencyToday()) {
  const base = new Date(defaultStrategyQuarter(now) + "T12:00:00Z");
  const options = [-3, 0, 3, 6, 9].map(shift => {
    const date = new Date(base);
    date.setUTCMonth(date.getUTCMonth() + shift);
    return date.toISOString().slice(0, 10);
  });
  return [...new Set([selected, ...options, ...recorded])].filter(isStrategyQuarter).sort().reverse();
}
export function safeStrategyUrl(input: string): string | null {
  if (input.length > 2048 || !/^https:\/\/[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^\s]*)?$/.test(input)) return null;
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password && !!url.hostname ? url.href : null;
  } catch { return null; }
}
const fields = {
  goal: 2000, research_notes: 3000, month_one: 3000, month_two: 3000, month_three: 3000,
  measure_plan: 2000, decision_notes: 2000,
} as const;
const fieldLabels = {
  goal: "Quarterly goal", research_notes: "Research and evidence", month_one: "First monthly campaign",
  month_two: "Second monthly campaign", month_three: "Third monthly campaign",
  measure_plan: "Measurement plan", decision_notes: "Decisions and approvals",
} as const;
export function readStrategyForm(clientId: string, form: FormData): { row: StrategyWrite } | { error: string } {
  const quarter = form.get("quarter_start");
  const current = form.get("revision");
  if (!isStrategyQuarter(quarter) || typeof current !== "string" || !/^\d+$/.test(current)
    || !Number.isSafeInteger(Number(current)) || Number(current) < 0 || Number(current) >= 10000)
    return { error: "Invalid quarter or version. Reload the plan." };
  const link = form.get("source_url");
  const source = typeof link === "string" ? safeStrategyUrl(link.trim()) : null;
  if (!source) return { error: "Add a valid HTTPS source plan or research document." };
  const row: StrategyWrite = { client_id: clientId, quarter_start: quarter, revision: Number(current) + 1,
    source_url: source, goal: "", research_notes: "", month_one: "", month_two: "", month_three: "",
    measure_plan: "", decision_notes: "" };
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const value = form.get(key);
    if (typeof value !== "string" || !value.trim() || value.trim().length > fields[key])
      return { error: fieldLabels[key] + " is required (up to " + fields[key] + " characters). Record unknowns explicitly." };
    row[key] = value.trim();
  }
  return { row };
}

// Each scope is shown separately, with its dated source and no inferred totals.
// Preserve ledger baseline semantics; this is NOT a reconstructed Day Zero or
// a claim that a measurement is attributable to a campaign.
export const strategyMetricKeys = ["qualified_leads", "forms", "calls", "search_clicks", "website_sessions", "gbp_call_clicks"] as const;
export function strategyPerformance(rows: GrowthMeasurement[], today = agencyToday()) {
  const groups = growthSeries(rows.filter(row => (strategyMetricKeys as readonly string[]).includes(row.metric)),
    { start: "0001-01-01", end: today, mode: "all" });
  return strategyMetricKeys.map(key => ({
    key, label: METRICS.find(m => m.key === key)!.label,
    entries: groups.filter(g => g.metric.key === key).map(g => ({
      key: g.key, scope: g.definition.scope, source: g.definition.source,
      currentValue: g.current?.status === "measured" ? g.current.value : null,
      status: g.current ? STATUS_LABELS[g.current.status] : "Not measured",
      start: g.current?.window_start, end: g.current?.window_end,
      stale: g.stale,
    })),
  }));
}
