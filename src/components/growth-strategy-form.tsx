"use client";

import { useActionState } from "react";
import { saveGrowthStrategy, type StrategyFormResult } from "@/app/growth-strategy-actions";
import { quarterLabel, quarterMonths, type StrategyRevision } from "@/lib/growth-strategy";

const inputs = [
  ["goal", "Quarterly goal", 2000, "Business priority, target customer and geography. Mark uncertain goals as proposed."],
  ["research_notes", "Research and evidence", 3000, "Demand, competition, source links, existing search intent, project proof, channel hypotheses and explicit unknowns."],
  ["month_one", "First campaign", 3000, "Audience, outcome, offer, organic and paid channels, landing path, specialist briefs and prerequisites."],
  ["month_two", "Second campaign", 3000, "Campaign or decision needed; do not assume demand or authorization."],
  ["month_three", "Third campaign", 3000, "Campaign or conditional scale plan; keep recruiting separate where relevant."],
  ["measure_plan", "Measurement plan", 2000, "Starting period, definitions, actual source/attribution checks and qualified outcome KPIs."],
  ["decision_notes", "Decisions and approvals", 2000, "Clearly record decisions already verified, owners, blockers and next approval. No publishing or spend authority comes from these notes."],
] as const;

export function GrowthStrategyForm({ clientId, quarter, revision }: { clientId: string; quarter: string; revision: StrategyRevision | null }) {
  const action = saveGrowthStrategy.bind(null, clientId);
  const [state, submit, pending] = useActionState<StrategyFormResult, FormData>(action, {});
  const months = quarterMonths(quarter);
  return (
    <form action={submit} className="space-y-4" data-growth-strategy-form>
      <input type="hidden" name="quarter_start" value={quarter}/>
      <input type="hidden" name="revision" value={revision?.revision ?? 0}/>
      <fieldset disabled={pending} className="space-y-4">
        <legend className="sr-only">Planning notes for {quarterLabel(quarter)}</legend>
        <label className="block space-y-1.5 text-sm font-semibold" htmlFor="strategy-source">
          <span>Source plan or research link (HTTPS)</span>
          <input className="field min-h-11 w-full" id="strategy-source" name="source_url" defaultValue={revision?.source_url ?? ""} required type="url" maxLength={2048} placeholder="https://docs.google.com/document/…"/>
        </label>
        {inputs.map(([key,label,max,hint]) => {
          const index = ["month_one","month_two","month_three"].indexOf(key);
          return <div key={key} className="space-y-1.5">
            <label className="block text-sm font-semibold" htmlFor={"strategy-"+key}>{index >= 0 ? months[index]+" campaign" : label}</label>
            <p className="text-xs text-muted-foreground" id={"hint-"+key}>{hint}</p>
            <textarea id={"strategy-"+key} name={key} required maxLength={max} defaultValue={revision?.[key] ?? ""} rows={4} className="field min-h-24 w-full whitespace-pre-wrap text-sm" aria-describedby={"hint-"+key}/>
          </div>;
        })}
        {state.error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-800">{state.error}</p>}
        <button type="submit" className="min-h-12 rounded-xl bg-orange-400 px-5 py-3 text-base font-bold text-navy-900 hover:bg-orange-300 focus-visible:ring-2 focus-visible:ring-navy-900 disabled:opacity-50">
          {pending ? "Saving…" : "Save internal draft revision"}
        </button>
        <p className="text-xs text-muted-foreground">Previous versions stay intact. This saves planning notes only; existing client approvals, publishing and spend controls are unchanged.</p>
      </fieldset>
    </form>
  );
}
