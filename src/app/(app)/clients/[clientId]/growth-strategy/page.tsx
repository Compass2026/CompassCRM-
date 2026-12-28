import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamMember } from "@/lib/team";
import { isUuid } from "@/lib/tasks";
import { loadGrowth } from "@/lib/growth-data";
import { defaultStrategyQuarter, isStrategyQuarter, quarterLabel, quarterMonths, strategyQuarterOptions, safeStrategyUrl, strategyPerformance } from "@/lib/growth-strategy";
import { GrowthStrategyForm } from "@/components/growth-strategy-form";

export const dynamic = "force-dynamic";

const action = "inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-navy-900 shadow-sm hover:border-orange-500 focus-visible:ring-2 focus-visible:ring-navy-900";
const card = "min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const note = "text-sm leading-relaxed text-muted-foreground";
const sections = [
  ["baseline", "Baseline", "bg-sky-100 border-sky-300 text-sky-950"],
  ["quarterly-goals", "Quarterly goals", "bg-indigo-100 border-indigo-300 text-indigo-950"],
  ["monthly-campaigns", "Monthly campaigns", "bg-orange-100 border-orange-300 text-orange-950"],
  ["performance", "Performance", "bg-emerald-100 border-emerald-300 text-emerald-950"],
  ["decisions", "Decisions", "bg-amber-100 border-amber-300 text-amber-950"],
] as const;
const dateLabel = (date?: string) => date ? date.slice(0, 10) : "Unknown";

export default async function GrowthStrategyPage({ params, searchParams }: {
  params: Promise<{clientId: string}>;
  searchParams: Promise<{quarter?: string; revision?: string; saved?: string}>;
}) {
  const { clientId } = await params;
  if (!isUuid(clientId)) notFound();
  const db = await createClient();
  // Defense in depth: this private strategy is only for team sessions. It is
  // never part of a portal view, shared client dashboard or privileged query.
  if (!(await getCurrentTeamMember(db))) redirect("/login");
  const { data: client, error: clientError } = await db.from("clients").select("id,name,service_scope").eq("id",clientId).maybeSingle();
  if (clientError) return <p role="alert">Client information is unavailable. Reload before planning.</p>;
  if (!client) notFound();
  const base = "/clients/" + clientId;
  const query = await searchParams;
  const quarter = isStrategyQuarter(query.quarter) ? query.quarter : defaultStrategyQuarter();
  const months = quarterMonths(quarter);
  const path = base + "/growth-strategy";
  const link = (start: string, revision?: number) => path + "?quarter=" + start + (revision ? "&revision=" + revision : "");
  const full = client.service_scope === "full";

  const [quartersQ, historyQ, packageQ, onboardingQ, growth] = await Promise.all([
    db.from("client_growth_strategy_revisions").select("quarter_start,revision").eq("client_id",clientId).order("quarter_start",{ascending:false}).limit(1000),
    db.from("client_growth_strategy_revisions").select("*").eq("client_id",clientId).eq("quarter_start",quarter).order("revision",{ascending:false}).limit(25),
    db.from("client_authority_packages").select("*").eq("client_id",clientId).maybeSingle(),
    db.from("client_onboarding_items").select("status").eq("client_id",clientId).eq("item_key","authority_package").maybeSingle(),
    loadGrowth(db, clientId),
  ]);
  const history = historyQ.data ?? [];
  const latest = history[0] ?? null;
  const requestedRevision = typeof query.revision === "string" && /^\d{1,5}$/.test(query.revision) ? Number(query.revision) : null;
  const older = !!(requestedRevision && requestedRevision !== latest?.revision);
  const historicalQ = older
    ? await db.from("client_growth_strategy_revisions").select("*").eq("client_id",clientId).eq("quarter_start",quarter).eq("revision",requestedRevision!).maybeSingle()
    : null;
  const strategyError = !!(quartersQ.error || historyQ.error || historicalQ?.error);
  const current = !strategyError ? (older ? historicalQ?.data ?? null : latest) : null;
  const pkg = packageQ.data;
  const packageError = !!(packageQ.error || onboardingQ.error);
  const packageStatus = pkg?.paused_at ? "Paused" : pkg?.source === "owner_directive" ? "Owner confirmed"
    : onboardingQ.data?.status === "verified" ? "Scope verified" : "Review required";
  const baseline = pkg ? [
    ["Facebook stills", pkg.facebook_stills, "per week"], ["Facebook Reels", pkg.facebook_reels, "per week"],
    ["GBP posts", pkg.gbp_stills, "per week"], ["Blogs", pkg.blogs, "per week"], ["Web page refreshes", pkg.monthly_refreshes, "per month"],
  ] as const : [];
  const source = current ? safeStrategyUrl(current.source_url) : null;
  const performance = growth.error ? [] : strategyPerformance(growth.rows);

  return <div className="space-y-5" data-wide-page data-growth-strategy>
    <section className="rounded-2xl bg-navy-900 p-5 text-white shadow-float sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[.18em] text-orange-300">Compass Command · Navigator</p>
          <h2 className="mt-2 font-heading text-3xl font-semibold tracking-tight">Growth Strategy</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-200">Strengthen the baseline, focus the quarter, and brief the specialists on what comes next. Private Compass planning, not a publishing or spending control.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {source && <a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 items-center rounded-xl bg-orange-400 px-5 py-3 text-base font-bold text-navy-900 hover:bg-orange-300 focus-visible:ring-2 focus-visible:ring-white">Open source plan ↗</a>}
          <Link href={base+"/growth"} className="inline-flex min-h-12 items-center rounded-xl border border-slate-400 px-5 py-3 text-base font-semibold text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-orange-300">View progress →</Link>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-lg bg-white/10 px-3 py-2 font-semibold">{quarterLabel(quarter)}</span>
        <span className="rounded-lg bg-amber-200 px-3 py-2 font-bold text-amber-950">{current ? "Internal draft · v"+current.revision : strategyError ? "Strategy unavailable" : "No recorded plan"}</span>
        {older && <span className="rounded-lg bg-white/10 px-3 py-2">Historical revision</span>}
      </div>
    </section>

    <nav aria-label="Strategy sections" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {sections.map(([id,title,color]) => <a key={id} href={"#"+id} className={"flex min-h-16 items-center rounded-xl border p-3 text-sm font-bold transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-navy-900 "+color}>{title} <span className="ml-auto" aria-hidden>↓</span></a>)}
    </nav>

    <div className="surface flex flex-wrap items-center justify-between gap-3 p-4">
      <form action={path} className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-xs font-semibold"><span>Planning quarter</span><select name="quarter" className="field min-h-11 w-36" defaultValue={quarter}>
          {strategyQuarterOptions(quarter,(quartersQ.data??[]).map(r=>r.quarter_start)).map(start => <option value={start} key={start}>{quarterLabel(start)}</option>)}
        </select></label>
        <button type="submit" className={action}>View quarter</button>
      </form>
      {latest && <Link className={action} href={link(quarter)}>Latest revision v{latest.revision}</Link>}
      {current && <span className={note}>Recorded {dateLabel(current.recorded_at)} · no launch authority</span>}
    </div>
    {query.saved && latest && query.saved===String(latest.revision) && !older && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-900">Internal draft revision {latest.revision} recorded. Publishing and spending controls unchanged.</p>}
    {strategyError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">Strategy records could not be read. No absence or approval is inferred. Reload after the strategy schema is available.</p>}
    {!strategyError && older && !current && <p role="alert" className="surface p-4">Requested revision not found for this client and quarter. <Link className="underline" href={link(quarter)}>View latest revision</Link>.</p>}

    <section id="baseline" className={card+" scroll-mt-4 space-y-3"} aria-labelledby="baseline-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-bold uppercase tracking-wider text-sky-800">01 · Delivery standard</p><h3 id="baseline-title" className="mt-1 font-heading text-xl font-semibold text-navy-900">Baseline</h3><p className={note}>Existing service package, not a new contract or proof of delivery.</p></div>
        {pkg && full && !packageError && <span className="rounded-lg border border-sky-200 bg-sky-100 px-3 py-2 text-xs font-bold text-sky-950">{packageStatus}</span>}
      </div>
      {packageError ? <p role="alert" className={note}>Recorded service scope unavailable.</p> : !full ? <p className={note}>This account is not enrolled in full-service growth planning.</p> : !pkg ? <p className={note}>No Authority service package is recorded. Verify scope in Plan and Onboarding.</p> :
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
          {baseline.map(([label,value,interval])=><div key={label} className="rounded-xl border border-sky-200 bg-sky-50 p-3">
            <p className="text-sm font-semibold text-sky-950">{label}</p><p className="mt-1 font-heading text-2xl font-semibold tabular-nums text-navy-900">{value}</p><p className="text-xs text-sky-900">{interval} per eligible site</p>
          </div>)}
        </div>}
      <p className={note}>Brand and location limits, held channels and actual approvals still apply. Proposed additions belong in the campaign brief, not in the baseline automatically.</p>
      <div className="flex flex-wrap gap-2">
        <Link className={action} href={base+"/plan"}>Service plan →</Link><Link className={action} href={base+"/onboarding"}>Onboarding →</Link><Link className={action} href={base+"/planner"}>Content planner →</Link>
      </div>
    </section>

    <section id="quarterly-goals" className={card+" scroll-mt-4 space-y-3"} aria-labelledby="goals-title">
      <p className="text-xs font-bold uppercase tracking-wider text-indigo-800">02 · Direction</p><h3 id="goals-title" className="font-heading text-xl font-semibold text-navy-900">Quarterly goals</h3>
      {current ? <><p className="whitespace-pre-wrap break-words text-base leading-relaxed">{current.goal}</p><div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4"><h4 className="font-semibold text-indigo-950">Research and evidence</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{current.research_notes}</p></div></> :
        <p className={note}>{strategyError ? "Plan unavailable." : "No goals are recorded for this revision. Add a sourced internal draft below when ready."}</p>}
      <div className="flex flex-wrap gap-2"><Link className={action} href={base+"/keywords"}>Tracked keywords →</Link><Link className={action} href={base+"/authority"}>Authority research →</Link><Link className={action} href={base+"/brand"}>Brand board →</Link></div>
    </section>

    <section id="monthly-campaigns" className={card+" scroll-mt-4 space-y-3"} aria-labelledby="campaigns-title">
      <p className="text-xs font-bold uppercase tracking-wider text-orange-800">03 · Incremental growth</p><h3 id="campaigns-title" className="font-heading text-xl font-semibold text-navy-900">Monthly campaigns</h3><p className={note}>Each proposed campaign is a brief for Forge, Beacon, Pulse, Vector and Relay to review. Keep execution and approval in the current channel workflows.</p>
      <div className="grid gap-3 lg:grid-cols-3">
        {months.map((month,i)=><article key={month} className="min-w-0 rounded-xl border border-orange-200 bg-orange-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-lg font-bold text-orange-950">{month}</h4><span className="rounded-lg bg-white border border-orange-200 px-2 py-1 text-xs font-semibold text-orange-950">{current ? "Proposed" : "Not recorded"}</span></div>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{current ? [current.month_one,current.month_two,current.month_three][i] : "No draft campaign recorded."}</p>
        </article>)}
      </div>
      <div className="flex flex-wrap gap-2"><Link className={action} href={base+"/planner"}>Organic planning →</Link><Link className={action} href={base+"/authority"}>Keyword campaigns →</Link><Link className={action} href={base+"/tasks"}>Specialist tasks →</Link></div>
    </section>

    <section id="performance" className={card+" scroll-mt-4 space-y-3"} aria-labelledby="performance-title">
      <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">04 · Evidence</p><h3 id="performance-title" className="font-heading text-xl font-semibold text-navy-900">Performance and measures</h3>
      <p className={note}>Latest recorded measurements, separately by source and scope. Not necessarily from this quarter or attributable to a campaign. No unknown becomes zero.</p>
      {current && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><h4 className="font-semibold text-emerald-950">Measurement plan</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{current.measure_plan}</p></div>}
      {growth.error ? <p role="alert" className={note}>Measurements unavailable. Open Progress to retry.</p> :
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {performance.map(m=><div key={m.key} className="min-w-0 rounded-xl border border-emerald-200 p-3">
            <h4 className="text-sm font-bold text-emerald-950">{m.label}</h4>
            {!m.entries.length ? <p className="mt-2 text-sm text-muted-foreground">Not measured</p> : <ul className="mt-2 space-y-3">
              {m.entries.slice(0,3).map(entry => <li className="min-w-0 border-t border-emerald-100 pt-2" key={entry.key}>
                <p className="font-heading text-xl font-semibold tabular-nums">{entry.currentValue===null ? entry.status : entry.currentValue.toLocaleString("en-US")}</p>
                <p className="break-words text-xs text-muted-foreground">{entry.source} · {entry.scope}</p><p className="text-xs text-muted-foreground">{dateLabel(entry.start)} – {dateLabel(entry.end)}{entry.stale ? " · Stale" : ""}</p>
              </li>)}
              {m.entries.length>3 && <li className="text-xs text-muted-foreground">Additional scopes are in Progress.</li>}
            </ul>}
          </div>)}
        </div>}
      <div className="flex flex-wrap gap-2"><Link className={action} href={base+"/growth"}>Verified progress →</Link><Link className={action} href={base+"/reports"}>Reporting ledger →</Link></div>
    </section>

    <section id="decisions" className={card+" scroll-mt-4 space-y-3"} aria-labelledby="decisions-title">
      <p className="text-xs font-bold uppercase tracking-wider text-amber-800">05 · Decision record</p><h3 id="decisions-title" className="font-heading text-xl font-semibold text-navy-900">Decisions and next actions</h3>
      <p className={note}>Recorded internal decisions and questions to resolve. An internal planning note never releases posts, approves a client campaign or authorizes ad spend.</p>
      {current ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 whitespace-pre-wrap break-words text-sm leading-relaxed">{current.decision_notes}</p> : <p className={note}>No decision notes recorded for this revision.</p>}
      {!strategyError && history.length>0 && <details className="rounded-xl border p-3">
        <summary className="cursor-pointer font-semibold text-sm">Revision history ({history.length}{history.length===25?"+":""})</summary>
        <ul className="mt-3 flex flex-wrap gap-2">{history.map(item=><li key={item.revision}><Link className={action} href={link(quarter,item.revision)}>v{item.revision} · {dateLabel(item.recorded_at)}</Link></li>)}</ul>
      </details>}
      {!strategyError && !older && full && <details className="rounded-xl border border-slate-300 p-4" open={!latest}>
        <summary className="cursor-pointer py-2 font-semibold text-navy-900">{latest ? "Revise draft" : "Create internal draft"}</summary>
        <div className="mt-3"><GrowthStrategyForm key={quarter+"-"+(latest?.revision??0)} clientId={clientId} quarter={quarter} revision={latest}/></div>
      </details>}
      {older && <Link className={action} href={link(quarter)}>Return to latest to revise →</Link>}
    </section>
  </div>;
}
