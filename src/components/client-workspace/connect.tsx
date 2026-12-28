import { salesSummary, stageNames, salesStage, stages } from "@/lib/connect-sales";
import { usd } from "@/lib/connect-sales";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, Compass, Globe2 } from "lucide-react";
import { formatWhen } from "@/lib/inquiries";
import type { InquiryRow } from "@/lib/inquiries-data";
import { monthKey, monthLabel, monthRows, reviewQueue, type Article } from "@/lib/compass-connect";

export type ConnectTab = "dashboard" | "leads" | "pipeline" | "marketing";
const tabs = ["dashboard", "leads", "pipeline", "marketing"] as const;
const panel = "min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm";
const action = "inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-blue-800 hover:underline";

export function ConnectNav({ view, change, total }: {
  view: ConnectTab; change: (tab: ConnectTab) => void; total: number;
}) {
  return <header className="flex flex-wrap items-center justify-between gap-x-6 bg-[#102641] px-2 pt-4 text-white sm:px-6 lg:pt-0">
    <div className="flex items-center gap-2 px-2 text-xl font-semibold tracking-tight lg:py-5">
      <Compass aria-hidden className="size-7 text-orange-400" />
      <span>Compass <span className="text-orange-300">Connect</span></span>
    </div>
    <nav aria-label="Compass Connect" className="mt-2 flex w-full items-stretch justify-between sm:gap-4 lg:mt-0 lg:w-auto">
      {tabs.map(key => <button key={key} type="button" aria-pressed={view === key}
        onClick={() => change(key)}
        className="min-h-12 border-b-[3px] border-transparent px-0.5 text-xs font-medium capitalize text-slate-300 hover:text-white aria-pressed:border-orange-400 aria-pressed:text-white sm:px-3 sm:text-sm lg:min-h-[72px]">
        {key.slice(0,1).toUpperCase() + key.slice(1)}{key === "leads" && <span aria-hidden className="ml-2 hidden rounded-md bg-white/10 px-2 py-1 text-xs sm:inline">{total}</span>}
      </button>)}
    </nav>
  </header>;
}

export function ConnectDashboard({ rows, now, total, leadLink, browse, month, setMonth, onOpen }: {
  rows: InquiryRow[]; now: number; total: number; leadLink: (id: string) => string;
  onOpen: () => void;
  browse: (status: string, month?: string) => void; month: string; setMonth: (key: string) => void;
}) {
  const queue = reviewQueue(rows);
  const received = monthRows(rows, month, now);
  const stats=salesSummary(rows,received,month);
  const outcomes=rows.flatMap(r=>r.connect_sale?.outcome?[r.connect_sale.outcome.slice(0,7)]:[]);
  const months = Array.from(new Set([monthKey(now), ...outcomes, ...rows.map(r => Date.parse(r.received_at))
    .filter(t => t <= now).map(monthKey)])).sort().reverse();
  const pending = rows.filter(r => r.status === "new").length;
  return <div className="grid items-start gap-5 lg:grid-cols-[1.15fr_1fr]">
    <section className={panel} aria-label="Needs attention">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
        <h2 className="text-lg font-semibold">Needs attention</h2>
        <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-900">{pending} new</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {queue.map(row => <li key={row.id}>
          <Link href={leadLink(row.id)} onClick={onOpen} className="flex items-center gap-3 px-5 py-4 hover:bg-slate-50">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-blue-50 text-sm font-semibold text-blue-900" aria-hidden>{row.name.trim().slice(0,1).toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{row.name}</p>
              <p className="truncate text-sm text-slate-600">{row.service_type || row.message}</p>
              <time dateTime={row.received_at} className="text-xs text-slate-500">{formatWhen(row.received_at)}</time>
            </div><ArrowRight className="size-4 shrink-0 text-blue-800" aria-hidden />
          </Link>
        </li>)}
      </ul>
      {!pending && <p className="p-5 text-sm text-slate-600">No new inquiries need review.</p>}
      <div className="flex flex-wrap justify-between gap-x-3 border-t border-slate-100 px-5 py-1">
        {pending > queue.length && <button type="button" className={action} onClick={() => browse("new")}>Review all new</button>}
        <button type="button" className={action} onClick={() => browse("")}>View all leads ({total}) <ArrowRight className="size-4" aria-hidden /></button>
      </div>
    </section>
    <section className={panel + " p-5"} aria-label="Monthly performance">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Monthly performance</h2>
        <select aria-label="Performance month" className="min-h-11 rounded-lg border border-slate-200 bg-white px-2 text-sm"
          value={month} onChange={e => setMonth(e.target.value)}>
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      </div>
      <p className="mt-3 text-sm text-slate-600">Leads received in {monthLabel(month)}, grouped by current status.</p>
      <button type="button" onClick={() => browse("", month)} className="mt-5 flex w-full items-center justify-between rounded-xl bg-[#102641] p-5 text-left text-white hover:bg-slate-800">
        <span><span className="block text-sm text-slate-200">Leads received</span><strong className="mt-1 block text-4xl">{received.length}</strong></span>
        <ArrowRight className="size-5 text-orange-300" aria-hidden />
      </button>
      <button type="button" className="flex min-h-12 w-full items-center justify-between gap-2 text-sm hover:text-blue-800" onClick={()=>browse("won",month)}>
        <span>Won from these leads</span><strong>{stats.converted} · {stats.conversion}</strong>
      </button>
      <details className="border-t border-slate-100 text-sm">
        <summary className="cursor-pointer py-3 font-semibold text-blue-800">View stages for these leads</summary>
        {[...stages,"closed" as const].map(stage=><button key={stage} type="button" onClick={()=>browse(stage,month)}
          className="flex min-h-11 w-full items-center justify-between gap-2 hover:text-blue-800">
          {stageNames[stage]}<strong>{received.filter(r=>salesStage(r)===stage).length}</strong>
        </button>)}
      </details>
      <div className="mt-2 rounded-xl bg-emerald-50 p-4 text-emerald-950">
        <h3 className="text-sm font-semibold">Booked in {monthLabel(month)}</h3>
        <p className="mt-1 break-words text-2xl font-semibold">{usd(stats.revenue)}</p>
        <p className="mt-1 text-xs">{stats.booked.length} won · Agreed value by win date, including earlier inquiries.</p>
        {!!stats.booked.length&&<details className="mt-2 text-sm"><summary className="cursor-pointer py-2 font-semibold">View booked work</summary>
          {stats.booked.map(r=><Link key={r.id} href={leadLink(r.id)} onClick={onOpen} className="flex flex-wrap justify-between gap-2 py-2">
            <span className="truncate">{r.name}</span><strong>{usd(r.connect_sale?.agreed??0)}</strong></Link>)}
        </details>}
      </div>
    </section>
  </div>;
}

export function ConnectMarketing({ articles }: { articles: Article[] }) {
  const [site, setSite] = useState("");
  const sites = [...new Set(articles.map(a => a.site))].sort();
  const visible = articles.filter(a => !site || a.site === site);
  return <section className={panel} aria-label="Published work">
    <div className="flex flex-wrap items-center justify-between gap-3 p-5">
      <h2 className="text-lg font-semibold">Published articles ({visible.length})</h2>
      <label className="flex min-w-0 items-center gap-2 text-sm">
        <Globe2 className="size-4 shrink-0" aria-hidden />
        <select className="min-h-11 min-w-0 rounded-lg border border-slate-200 bg-white px-2" aria-label="Filter articles by website"
          value={site} onChange={e => setSite(e.target.value)}>
          <option value="">All websites</option>
          {sites.map(host => <option key={host}>{host}</option>)}
        </select>
      </label>
    </div>
    {!visible.length && <p className="px-5 pb-5 text-sm text-slate-600">No published articles to show yet.</p>}
    <ul className="divide-y divide-slate-100 border-t border-slate-100">
      {visible.map(a => <li key={a.url}>
        <a className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50" href={a.url} target="_blank" rel="noopener noreferrer">
          <div className="min-w-0 break-words">
            <p className="text-xs text-slate-600">{a.site} · <time dateTime={a.date}>{new Date(a.date+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"})}</time></p>
            <p className="mt-1 font-semibold text-blue-900">{a.title}</p>
          </div><ArrowUpRight aria-hidden className="size-4 shrink-0 text-blue-800" />
        </a>
      </li>)}
    </ul>
  </section>;
}
