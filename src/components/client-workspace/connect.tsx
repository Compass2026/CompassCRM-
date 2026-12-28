import type { PipelineModel } from "@/lib/connect-pipeline";
import { primaryLead, intakeSummary, route } from "@/lib/connect-sources";
import { SourceReport } from "./sources";
import { salesSummary, stageNames, salesStage, stages } from "@/lib/connect-sales";
import { usd } from "@/lib/connect-sales";
import type { Channel, Marketing, Snapshot } from "@/lib/connect-marketing";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, Compass, Globe2, Phone } from "lucide-react";
import { inquiryWebsite } from "@/lib/client-workspace";
import { FollowupQueue, useToday } from "./followups";
import type { InquiryRow } from "@/lib/inquiries-data";
import { monthKey, monthLabel, monthRows, type Article } from "@/lib/compass-connect";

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

export function ConnectDashboard({ rows, now, total, leadLink, browse, month, setMonth, onOpen, openPipeline, pipeline }: {
  rows: InquiryRow[]; now: number; total: number; leadLink: (id: string) => string;
  onOpen: () => void; openPipeline: (urgent:boolean) => void; pipeline:PipelineModel;
  browse: (status: string, month?: string, method?: string, host?: string) => void;
  month: string; setMonth: (key: string) => void;
}) {
  const today = useToday(now);
  const followups = {rows:rows.filter(r=>r.connect_source?.kind!=="test"), today, leadLink, onOpen};
  const {jobs,attention:queue,priorities} = pipeline;
  const pending = jobs.filter(r => salesStage(r)==="new");
  const current = monthKey(now);
  const thisMonth = monthRows(pending,current,now).length;
  const currentLabel = monthLabel(current).split(" ")[0];
  const received = monthRows(rows, month, now);
  const leads = received.filter(primaryLead);
  const intake = intakeSummary(leads,inquiryWebsite);
  const stats = salesSummary(jobs,leads,month);
  const closed = leads.filter(r=>salesStage(r)==="closed").length;
  const outcomes=rows.flatMap(r=>r.connect_sale?.outcome?[r.connect_sale.outcome.slice(0,7)]:[]);
  const months = Array.from(new Set([current, ...outcomes, ...rows.map(r => Date.parse(r.received_at))
    .filter(t => t <= now).map(monthKey)])).sort().reverse();
  const metrics = [
    {label:"Inquiries", count:leads.length, method:""},
    {label:"Website forms", count:intake.forms, method:"Website form"},
    {label:"Calls", count:intake.calls, method:"Phone call"},
    ...(intake.other ? [{label:"Other",count:intake.other,method:"Other"}] : []),
  ];
  return <>
    <FollowupQueue {...followups}/>
    <div className="grid gap-5 lg:grid-cols-[1.04fr_1fr]">
      <section className={panel+" flex min-w-0 flex-col p-4 sm:p-6"} aria-label="Needs attention">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold tracking-tight">Needs Attention</h2>
          <span className="rounded-full bg-orange-50 px-3 py-1.5 text-sm font-semibold text-orange-900">{queue.length} of {pipeline.open.length} open</span>
        </div>
        <p className="mb-4 mt-3 text-sm text-slate-600">{queue.length
          ? "Due follow-ups first, then older inquiries and missing next steps."
          : "No overdue follow-ups or missing next steps to review."}</p>
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {queue.slice(0,4).map(row => {
            const priority=priorities.get(row.id)!;
            const method = route(row);
            const call = method==="Phone call";
            const Icon = call ? Phone : Globe2;
            return <li key={row.id}>
              <Link href={leadLink(row.id)} onClick={onOpen} className="flex items-center gap-3 py-4 hover:bg-slate-50">
                <span className={"grid size-10 shrink-0 place-items-center rounded-xl "+(call?"bg-teal-50 text-teal-700":"bg-blue-50 text-blue-800")}>
                  <Icon className="size-5" aria-hidden/>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{row.name}</p>
                  <p className="line-clamp-2 break-words text-sm text-slate-600">{priority.task}</p>
                </div>
                <span className={"max-w-[38%] rounded-lg px-2 py-1 text-xs font-semibold "+(priority.rank===0?"bg-red-50 text-red-800":"bg-orange-50 text-orange-900")}>{priority.label}</span>
                <ArrowRight className="size-4 shrink-0 text-blue-800" aria-hidden/>
              </Link>
            </li>;
          })}
        </ul>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-100 pt-4">
          {queue.length>0 && <button type="button" className="inline-flex min-h-11 items-center gap-3 rounded-xl bg-blue-800 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-900" onClick={()=>openPipeline(true)}>
            Review {queue.length} in Pipeline <ArrowRight aria-hidden className="size-4"/>
          </button>}
          <FollowupQueue {...followups} upcoming/>
        </div>
        {pending.length>0&&<div className="mt-2 flex flex-wrap items-center gap-x-3">
          <button type="button" className={action} onClick={()=>browse("new")}>New leads ({pending.length})</button>
          <span className="text-xs text-slate-600">{thisMonth} from {currentLabel} · {pending.length-thisMonth} from earlier months</span>
        </div>}
        <button type="button" className={action+" mt-1 self-start"} onClick={()=>browse("")}>View all leads ({total}) <ArrowRight className="size-4" aria-hidden/></button>
      </section>
      <section className={panel+" flex min-w-0 flex-col p-4 sm:p-6"} aria-label="Monthly performance">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold tracking-tight">Monthly performance</h2>
          <select aria-label="Performance month" className="min-h-11 max-w-full rounded-lg border border-slate-200 bg-white px-2 text-sm"
            value={month} onChange={e => setMonth(e.target.value)}>
            {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </div>
        <div className={"mt-4 grid divide-x divide-white/20 rounded-xl bg-[#102641] py-4 text-white "+(intake.other?"grid-cols-2 sm:grid-cols-4":"grid-cols-3")}>
          {metrics.map(({label,count,method})=><button key={label} type="button" disabled={!count}
            className="flex min-w-0 flex-col items-center justify-center gap-1 px-1 py-1 enabled:hover:bg-white/10"
            onClick={()=>browse("",month,method)}>
            <strong className={method?"text-2xl":"text-3xl"}>{count}</strong>
            <span className="text-xs text-slate-200 sm:text-sm">{label}</span>
          </button>)}
        </div>
        {received.length!==leads.length && <p className="mt-2 text-xs text-slate-600">Linked contacts and reviewed tests are excluded.</p>}
        {intake.forms>0 && <div className="mt-5">
          <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-slate-600">Forms by website</h3>
          {intake.sites.map(([host,count])=><button key={host} type="button" onClick={()=>browse("",month,"Website form",host)}
            className="grid min-h-11 w-full grid-cols-[1fr_1fr_2ch] items-center gap-3 text-left text-sm hover:text-blue-800">
            <span className="min-w-0 break-all">{host}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
              <span className="block h-full rounded-full bg-blue-700" style={{width:(100*count/intake.sites[0][1])+"%"}}/>
            </span>
            <strong className="text-right">{count}</strong>
          </button>)}
        </div>}
        <div className="mt-4 border-t border-slate-100 pt-4">
          <h3 className="font-semibold">Bookings</h3>
          {!stats.booked.length ? <p className="mt-2 text-sm text-slate-600">No wins recorded for {monthLabel(month)} yet.</p> :
            <>
              <p className="mt-1 break-words text-2xl font-semibold text-emerald-800">{usd(stats.revenue)}</p>
              <p className="text-sm text-slate-600">{stats.booked.length} won in {monthLabel(month)}, including earlier inquiries.</p>
              <details className="mt-2 text-sm"><summary className="cursor-pointer py-2 font-semibold text-blue-800">View booked work</summary>
                {stats.booked.map(r=><Link key={r.id} href={leadLink(r.id)} onClick={onOpen} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="truncate">{r.name}</span><strong>{usd(r.connect_sale?.agreed??0)}</strong></Link>)}
              </details>
            </>}
          {closed>0 && <p className="mt-1 text-sm text-slate-600">{closed} {closed===1?"inquiry":"inquiries"} from {monthLabel(month)} closed without a sales outcome.</p>}
        </div>
        <div className="mt-auto flex flex-wrap justify-between gap-x-4 pt-2">
          {closed>0 && <button type="button" className={action} onClick={()=>browse("closed",month)}>
            Review {closed} closed {closed===1?"inquiry":"inquiries"} <ArrowRight className="size-4" aria-hidden/>
          </button>}
          <button type="button" className={action} onClick={()=>openPipeline(false)}>View pipeline <ArrowRight className="size-4" aria-hidden/></button>
        </div>
        {leads.length>0 && <details className="border-t border-slate-100 text-sm">
          <summary className="cursor-pointer py-3 font-semibold text-blue-800">View stages for these leads</summary>
          <p className="text-slate-600">Won from these leads · {stats.converted} ({stats.conversion})</p>
          {[...stages,"closed" as const].map(stage=><button key={stage} type="button" onClick={()=>browse(stage,month)}
            className="flex min-h-11 w-full items-center justify-between gap-2 hover:text-blue-800">
            {stageNames[stage]}<strong>{leads.filter(r=>salesStage(r)===stage).length}</strong>
          </button>)}
        </details>}
      </section>
    </div>
    <SourceReport rows={rows} received={received} booked={stats.booked} leadLink={leadLink}/>
  </>;
}

function calendar(value:string) {
  const fixed=value.length===10;
  return new Date(fixed?value+"T12:00:00Z":value).toLocaleDateString("en-US",{
    year:"numeric",month:"short",day:"numeric",timeZone:fixed?"UTC":"America/Chicago"});
}
function range(p:Snapshot) {
  return calendar(p.start)+" to "+calendar(p.end);
}
function ChannelCard({channel}:{channel:Channel}) {
  const name=channel.platform==="facebook"?"Facebook":"Google Business Profile";
  const state={enabled:"Publishing enabled",check:"Connection needs review",off:"Publishing off",missing:"No account connected"};
  const live=channel.posts.filter(p=>p.state==="published");
  const upcoming=channel.posts.filter(p=>p.state==="scheduled").sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  return <section aria-label={name} className={panel+" p-5"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{name}</h3>
      <span className={"rounded-md px-2 py-1 text-xs font-medium "+(channel.state==="enabled"?"bg-emerald-50 text-emerald-900":"bg-slate-100 text-slate-700")}>{state[channel.state]}</span>
    </div>
    {!live.length&&!upcoming.length&&<p className="mt-3 text-sm text-slate-600">No verified Compass posts to display.</p>}
    {!!live.length&&<details className="mt-3"><summary className="cursor-pointer py-2 text-sm font-semibold text-blue-900">Published ({live.length})</summary>
      {live.map(p=><a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer" className={action+" flex w-full border-t border-slate-100"}>
        View post · {calendar(p.at)} <ArrowUpRight className="size-4" aria-hidden/></a>)}</details>}
    {!!upcoming.length&&<details className="mt-2"><summary className="cursor-pointer py-2 text-sm font-semibold text-blue-900">Scheduled ({upcoming.length})</summary>
      {upcoming.map((p,i)=><p key={i} className="border-t border-slate-100 py-2 text-sm">
        {calendar(p.at)} · {new Date(p.at).toLocaleTimeString("en-US",{timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"})} Central</p>)}
    </details>}
  </section>;
}

export function ConnectMarketing({ articles,marketing }: { articles: Article[]; marketing:Marketing|null }) {
  const [site, setSite] = useState("");
  const sites = [...new Set([...articles.map(a => a.site),...(marketing?.sites.map(s=>s.host)??[])])].sort();
  const visible = articles.filter(a => !site || a.site === site);
  return <div className="space-y-5">
    {marketing&&<>
      <section aria-label="Website performance">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Website performance</h2>
          <p className="text-xs text-slate-600">Latest available results for each source</p>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {marketing.sites.map(s=><article key={s.host} className={panel+" p-4 sm:p-5"}>
            <div className="flex items-center gap-2 text-blue-950"><Globe2 aria-hidden className="size-4 shrink-0"/>
              <h3 className="min-w-0 break-all font-semibold">{s.host}</h3></div>
            <p className="mt-2 text-xs text-slate-600">{s.pushed?"Last site push · "+calendar(s.pushed):"No site push on file"}</p>
            <div className="mt-4 rounded-xl bg-[#102641] p-4 text-white">
              <p className="text-xs text-slate-200">Google Analytics</p>
              {s.traffic?<><div className="my-2 flex flex-wrap gap-x-5 gap-y-2">
                <span><strong className="block text-2xl">{s.traffic.sessions.toLocaleString("en-US")}</strong>Sessions</span>
                <span><strong className="block text-2xl">{s.traffic.views.toLocaleString("en-US")}</strong>Page views</span></div>
                <p className="text-xs text-slate-200">{range(s.traffic)}</p></>:<p className="mt-2 text-sm">No traffic data yet</p>}
            </div>
            <div className="py-4">
              <h4 className="text-sm font-semibold">Google Search</h4>
              {s.search?<><p className="mt-1 text-sm"><strong>{s.search.clicks.toLocaleString("en-US")}</strong> clicks · <strong>{s.search.impressions.toLocaleString("en-US")}</strong> impressions</p>
              <p className="mt-1 text-xs text-slate-600">{range(s.search)}</p></>:<p className="mt-1 text-sm text-slate-600">No search data yet</p>}
            </div>
            <a href="#connect-articles" onClick={()=>setSite(s.host)} className={action+" mt-3"}>Published articles ({articles.filter(a=>a.site===s.host).length}) <ArrowRight className="size-4" aria-hidden/></a>
          </article>)}
        </div>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        {marketing.channels.map(c=><ChannelCard key={c.platform} channel={c}/>)}
      </div>
    </>}
    <section id="connect-articles" className={panel+" scroll-mt-4"} aria-label="Published work">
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
  </section></div>;
}
