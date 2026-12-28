"use client";

import { primaryLead, route } from "@/lib/connect-sources";
import { SourceEditor } from "./sources";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Compass,
  Globe2,
  Inbox,
  LayoutDashboard,
  GitBranch,
  Mail,
  MessageSquare,
  Phone,
  Search,
  ShieldCheck,
  StickyNote,
  Users,
} from "lucide-react";
import { NoteForm, StatusControls } from "@/components/inquiries/inquiry-forms";
import { StatusBadge } from "@/components/inquiries/inquiry-views";
import {
  filterWorkspace,
  inquiryWebsite,
  workspaceSummary,
} from "@/lib/client-workspace";
import type { EventRow, InquiryRow, NoteRow } from "@/lib/inquiries-data";
import { formatWhen, mailtoHref, telHref } from "@/lib/inquiries";
import { cn } from "@/lib/utils";
import { MailboxConnection, MailboxThread } from "./mailbox";
import { LeadText, WorkspacePhone, LeadCalls } from "./phone";
import { monthKey, monthLabel, monthRows, type Article } from "@/lib/compass-connect";
import type { Marketing } from "@/lib/connect-marketing";
import { ConnectDashboard, ConnectMarketing, ConnectNav, type ConnectTab } from "./connect";
import { pageOf, repeatIds } from "@/lib/connect-followups";
import { ChannelHistory } from "./channel-history";
import { FollowupEditor, LeadHistory } from "./followups";
import { SalesEditor, SalesPipeline, SalesBadge } from "./sales";
import { salesStage, stages, stageNames } from "@/lib/connect-sales";
import { LeadPipeline } from "./pipeline";

type Props = {
  clientId: string;
  businessName: string;
  rows: InquiryRow[];
  now: number;
  total: number | null;
  selected: InquiryRow | null;
  notes: NoteRow[];
  events: EventRow[];
  basePath: string;
  openLead?: boolean;
  error?: string | null;
  marketing?: Marketing | null;
  articles?: Article[] | null;
  preview?: boolean;
};

const panel = "rounded-2xl border border-slate-200 bg-white shadow-sm";
const smallLabel =
  "text-[11px] font-semibold uppercase tracking-[.13em] text-slate-500";

// Keep fields and channel history visible while leaving navigation interactive.
function PreviewControls({ preview, children }: { preview: boolean; children: React.ReactNode }) {
  if (!preview) return <>{children}</>;
  return <fieldset disabled className="min-w-0 [&_button]:cursor-not-allowed [&_button]:opacity-50">{children}</fieldset>;
}

export function ClientWorkspace({
  clientId,
  businessName,
  rows,
  now,
  total,
  selected: current,
  notes,
  events,
  basePath,
  openLead = false,
  error,
  articles = null,
  marketing = null,
  preview = false,
}: Props) {
  const connect = articles !== null;
  const jobs = useMemo(()=>rows.filter(primaryLead),[rows]);
  const [period, setPeriod] = useState(() => monthKey(now));
  const [intake, setIntake] = useState("");
  const [filterMonth, setFilterMonth] = useState("");
  const [pageNumber, setPageNumber] = useState(1);
  const [repeatOnly, setRepeatOnly] = useState(false);
  const repeats = useMemo(() => repeatIds(rows), [rows]);
  function resetList() {
    setPageNumber(1);
    setRepeatOnly(false);
  }
  const [view, setView] = useState<ConnectTab | "inbox">(
    openLead ? "leads" : "dashboard",
  );
  const [mailConnected, setMailConnected] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [website, setWebsite] = useState("");
  const [recentOnly, setRecentOnly] = useState(false);
  const [channel, setChannel] = useState<"email" | "sms">("email");
  const summary = useMemo(() => workspaceSummary(rows, now), [rows, now]);
  function browse(nextStatus: string, month = "", method = "", host = "") {
    resetList();
    setFilterMonth(month);
    setIntake(method);
    setRecentOnly(false);
    setStatus(nextStatus);
    setWebsite(host);
    setQuery("");
    setView("leads");
  }
  const matches = useMemo(
    () =>
      filterWorkspace(filterMonth ? monthRows(jobs, filterMonth, now) : connect && status ? jobs : rows, query, connect ? "" : status, website)
        .filter(row=>!intake || route(row)===intake)
        .filter(row=>!connect||!status||salesStage(row)===status).filter(
        (row) =>
          !recentOnly ||
          (Date.parse(row.received_at) >= now - 7 * 86400000 &&
            Date.parse(row.received_at) <= now),
      ),
    [rows, jobs, query, status, website, recentOnly, now, filterMonth, connect, intake],
  );
  const visible = connect && repeatOnly ? matches.filter(row => repeats.has(row.id)) : matches;
  const {page,last,items} = pageOf(visible,pageNumber);
  const limited = total != null && total > rows.length;
  const leadLink = (id: string) => `${basePath}?lead=${encodeURIComponent(id)}`;
  const filtered = !!(intake || repeatOnly || filterMonth || status || query || website);
  const showDetail = openLead && (!filtered || visible.some(row => row.id === current?.id));
  const selected = !connect || showDetail ? current : null;
  const phone = selected && telHref(selected.phone_e164, selected.phone);
  const email = selected && mailtoHref(selected.email, businessName);

  return (
    <div
      className="overflow-hidden rounded-3xl border border-slate-200 bg-[#f5f7fb] text-slate-900 shadow-xl"
      data-client-workspace
    >
      {connect && <ConnectNav view={view === "inbox" ? "leads" : view} total={total ?? rows.length}
        change={tab => tab === "leads" ? browse("") : setView(tab)} />}
      <div className="flex min-h-[820px] flex-col lg:flex-row">
        {!connect && <aside className="flex shrink-0 flex-col bg-[#101d35] p-5 text-white lg:w-56 lg:p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl border border-white/15 bg-white/5">
              <Compass className="size-6 text-orange-400" aria-hidden="true" />
            </span>
            <div>
              <p className="text-lg font-semibold tracking-tight">Compass</p>
              <p className="text-[10px] tracking-[.18em] text-slate-400 uppercase">
                Client workspace
              </p>
            </div>
          </div>
          <div className="my-6 hidden border-y border-white/10 py-5 lg:block">
            <p className="text-[10px] font-semibold tracking-widest text-slate-400 uppercase">
              Your business
            </p>
            <p className="mt-2 text-sm font-semibold leading-relaxed">
              {businessName}
            </p>
            <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-300">
              <ShieldCheck
                className="size-3.5 text-emerald-400"
                aria-hidden="true"
              />{" "}
              Private workspace
            </p>
          </div>
          <nav
            aria-label="Workspace"
            className="mt-5 flex gap-2 overflow-x-auto lg:mt-0 lg:flex-col"
          >
            {(
              [
                { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
                { key: "leads", label: "Leads", icon: Users },
                { key: "pipeline", label: "Pipeline", icon: GitBranch },
                { key: "inbox", label: "Inbox", icon: MessageSquare },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setView(item.key)}
                aria-pressed={view === item.key}
                className={cn(
                  "flex min-h-11 items-center gap-3 whitespace-nowrap rounded-xl px-3.5 text-left text-sm transition",
                  view === item.key
                    ? "bg-white/10 font-semibold text-white ring-1 ring-white/10"
                    : "text-slate-400 hover:bg-white/5 hover:text-white",
                )}
              >
                <item.icon
                  className={cn(
                    "size-4",
                    view === item.key && "text-orange-400",
                  )}
                  aria-hidden="true"
                />
                {item.label}
                {item.key === "leads" && (
                  <span className="ml-auto rounded-md bg-white/10 px-1.5 text-xs">
                    {total ?? rows.length}
                  </span>
                )}
              </button>
            ))}
          </nav>
          <div className="mt-auto hidden pt-12 lg:block">
            <div className="rounded-xl border border-white/10 p-4">
              <p className="text-sm font-medium">
                A clearer path to follow-up.
              </p>
              <p className="mt-2 text-xs leading-5 text-slate-400">
                Your inquiries, conversations and next steps, together.
              </p>
            </div>
            <p className="mt-5 text-[10px] text-slate-500">
              POWERED BY COMPASS MARKETING
            </p>
          </div>
        </aside>}

        <section
          aria-label="Workspace content"
          className="min-w-0 flex-1 p-4 sm:p-7 xl:p-9"
        >
          {connect ? (
            <header className="mb-5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className={smallLabel}>{businessName}</p>
                <h1 className="mt-2 text-2xl font-semibold capitalize tracking-tight sm:text-3xl">{view}</h1>
              </div>
              {view==="dashboard" && <p className="text-sm text-slate-600">
                {new Date(now).toLocaleDateString("en-US",{dateStyle:"full",timeZone:"America/Chicago"})}
              </p>}
            </header>
          ) : <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className={smallLabel}>{businessName}</p>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                {view === "dashboard"
                  ? "Your next opportunity starts here."
                  : view === "pipeline"
                    ? "Move every lead forward."
                  : view === "leads"
                    ? "Every lead. One place."
                    : "Keep the conversation going."}
              </h1>
              <p className="mt-2 text-sm text-slate-500">
                {view === "dashboard"
                  ? "See what came in, what needs attention, and what happens next."
                  : view === "pipeline"
                    ? "Track first contact, ongoing follow-up, and closed inquiries."
                  : view === "leads"
                    ? "Find an inquiry, review the details, and keep your follow-up moving."
                    : "A workspace for email, text messages and your team's notes."}
              </p>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              <span className="size-1.5 rounded-full bg-orange-500" />
              {preview ? "Workspace preview" : "Client workspace"}
            </span>
          </header>}
          {preview && (
            <p className="mb-5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs leading-5 text-blue-900">
              <strong>Read-only preview</strong> · Live client data. Calls, sending and edits are disabled.
            </p>
          )}
          <div hidden={connect && (view !== "leads" || !selected)}>
            <MailboxConnection
              clientId={clientId}
              onConnected={setMailConnected}
            />
          </div>
          <PreviewControls preview={preview}>
            <WorkspacePhone readOnly={preview}
              hideIdle={connect && (view !== "leads" || !selected)}
              clientId={clientId}
              inquiryId={!connect || view === "leads" ? selected?.id : undefined}
              leadName={!connect || view === "leads" ? selected?.name : undefined}
              leadPhone={!connect || view === "leads" ? selected?.phone_e164 : undefined}
            />
          </PreviewControls>
          {error && (
            <p
              role="alert"
              className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            >
              Inquiries could not be loaded. Refresh to retry. Counts below may
              be unavailable.
            </p>
          )}
          {limited && (
            <p className="mb-4 text-xs text-slate-600">
              Showing the newest {rows.length} of {total} inquiries. Summary
              cards, search and filters below apply to these loaded records.
            </p>
          )}

          {connect && view === "dashboard" && !error && (
            <ConnectDashboard rows={rows} now={now} total={total ?? rows.length} leadLink={leadLink}
              browse={browse} month={period} setMonth={setPeriod} onOpen={() => browse("")}
              openPipeline={() => setView("pipeline")} />
          )}
          {connect && view === "marketing" && <ConnectMarketing articles={articles} marketing={marketing} />}
          {connect && view === "pipeline" && !error && <SalesPipeline rows={jobs} leadLink={leadLink} browse={browse}/>}
          {!connect && (view === "dashboard" || view === "pipeline") && (
            <LeadPipeline
              rows={rows}
              basePath={basePath}
              board={view === "pipeline"}
              unavailable={!!error}
              onStage={(stage) => {
                resetList();
                setFilterMonth("");
                setStatus(stage);
                setQuery("");
                setWebsite("");
                setRecentOnly(false);
                setView("leads");
              }}
              onOpen={() => {
                resetList();
                setFilterMonth("");
                setStatus("");
                setQuery("");
                setWebsite("");
                setRecentOnly(false);
                setView("leads");
              }}
            />
          )}

          {!connect && view === "dashboard" && (
            <>
              <section
                aria-label="Inquiry summary"
                className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4"
              >
                {[
                  {
                    label: "New inquiries",
                    value: summary.statuses.new,
                    description: "Ready for first follow-up",
                    icon: Inbox,
                    status: "new",
                    accent: true,
                  },
                  {
                    label: "Contacted",
                    value: summary.statuses.contacted,
                    description: "Keep the follow-up moving",
                    icon: MessageSquare,
                    status: "contacted",
                  },
                  {
                    label: "Closed",
                    value: summary.statuses.closed,
                    description: "Marked closed in your workspace",
                    icon: CheckCircle2,
                    status: "closed",
                  },
                  {
                    label: "Last 7 days",
                    value: summary.lastSevenDays,
                    description: "Website inquiries received",
                    icon: Globe2,
                    status: "",
                  },
                ].map((card) => (
                  <button
                    type="button"
                    key={card.label}
                    onClick={() => {
                      setStatus(card.status);
                      setRecentOnly(card.label === "Last 7 days");
                      setView("leads");
                    }}
                    className={cn(
                      panel,
                      "relative min-h-36 p-4 text-left transition hover:border-blue-300 sm:p-5",
                      card.accent && "border-orange-200",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-500">
                        {card.label}
                      </span>
                      <card.icon
                        className={cn(
                          "size-4",
                          card.accent ? "text-orange-600" : "text-slate-400",
                        )}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="mt-4 text-3xl font-semibold tracking-tight">
                      {error ? "Unavailable" : card.value}
                    </p>
                    <p className="mt-2 text-[11px] text-slate-500">
                      {card.description}
                    </p>
                  </button>
                ))}
              </section>
              <div className="mb-6 grid gap-5 xl:grid-cols-[1.5fr_1fr]">
                <section className="relative overflow-hidden rounded-2xl bg-[#172b4c] p-6 text-white">
                  <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-orange-300">
                    Your follow-up focus
                  </p>
                  <h2 className="mt-3 max-w-md text-xl font-semibold leading-snug text-white">
                    {summary.statuses.new
                      ? `${summary.statuses.new} new inquiries are ready for review.`
                      : "You are up to date on new inquiries."}
                  </h2>
                  <p className="mt-3 max-w-md text-sm leading-6 text-slate-300">
                    Open a lead to review the request, add a note, and update
                    its status. Inquiry counts include test submissions and
                    unqualified requests until reviewed.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setView("leads");
                      setStatus("new");
                      setRecentOnly(false);
                    }}
                    className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg bg-white px-4 text-xs font-semibold text-slate-900"
                  >
                    Review new inquiries{" "}
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </section>
                <section className={cn(panel, "p-5")}>
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">
                      Inquiries by website
                    </h2>
                    <Globe2
                      className="size-4 text-slate-400"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="mt-4 space-y-4">
                    {Object.entries(summary.websites).map(([host, count]) => (
                      <button
                        key={host}
                        type="button"
                        onClick={() => {
                          setWebsite(host);
                          setStatus("");
                          setRecentOnly(false);
                          setView("leads");
                        }}
                        className="block w-full text-left"
                      >
                        <div className="mb-1.5 flex gap-2 text-xs">
                          <span className="min-w-0 flex-1 truncate">
                            {host}
                          </span>
                          <span className="font-semibold">{count}</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-blue-700"
                            style={{
                              width: `${(count / Math.max(summary.total, 1)) * 100}%`,
                            }}
                          />
                        </div>
                      </button>
                    ))}
                    {!rows.length && (
                      <p className="text-xs text-slate-500">
                        Website breakdown appears after your first inquiry.
                      </p>
                    )}
                  </div>
                </section>
              </div>
            </>
          )}

          {(connect ? view === "leads" : view !== "pipeline") && <section
            className={cn(panel, "overflow-hidden")}
            aria-label="Lead workspace"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="font-semibold">
                  {view === "inbox" ? "Lead conversations" : "Your inquiries"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {view === "inbox"
                    ? "Select a lead to review their request and communication options."
                    : "Newest inquiries first. Select a name to see the full request."}
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                {visible.length} {connect ? "matching" : "shown"}
              </span>
            </div>
            <div className="flex flex-wrap gap-2 border-b border-slate-200 bg-slate-50/60 p-3">
              <label className="flex min-w-40 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3">
                <Search className="size-4 text-slate-400" aria-hidden="true" />
                <span className="sr-only">Search leads</span>
                <input
                  value={query}
                  onChange={(e) => { setPageNumber(1); setQuery(e.target.value); }}
                  placeholder="Search name, email, phone or request"
                  className="h-10 w-full min-w-0 bg-transparent text-sm outline-none"
                />
              </label>
              {connect && <button type="button" aria-pressed={repeatOnly}
                onClick={() => { setPageNumber(1); setRepeatOnly(!repeatOnly); }}
                className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs aria-pressed:bg-blue-100">
                Repeat contacts ({repeats.size})
              </button>}
              {intake && (
                <button type="button" onClick={() => { setIntake(""); setPageNumber(1); }}
                  className="min-h-10 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs text-blue-800">
                  {intake} ×
                </button>
              )}
              {filterMonth && (
                <button type="button" onClick={() => { setFilterMonth(""); setPageNumber(1); }}
                  className="min-h-10 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs text-blue-800">
                  {monthLabel(filterMonth)} ×
                </button>
              )}
              {recentOnly && (
                <button
                  type="button"
                  onClick={() => setRecentOnly(false)}
                  className="rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs text-blue-800"
                >
                  Last 7 days ×
                </button>
              )}
              <label>
                <span className="sr-only">Filter by status</span>
                <select
                  className="h-10 max-w-full rounded-lg border border-slate-200 bg-white px-3 text-xs"
                  value={status}
                  onChange={(e) => { setPageNumber(1); setStatus(e.target.value); }}
                >
                  <option value="">All statuses</option>
                  {connect ? [...stages,"closed" as const].map(k=><option key={k} value={k}>{stageNames[k]}</option>) : <>
                  <option value="new">New</option>
                  <option value="contacted">Contacted</option>
                  <option value="closed">Closed</option></>}
                </select>
              </label>
              <label>
                <span className="sr-only">Filter by website</span>
                <select
                  className="h-10 max-w-64 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                  value={website}
                  onChange={(e) => { setPageNumber(1); setWebsite(e.target.value); }}
                >
                  <option value="">All websites</option>
                  {Object.keys(summary.websites).map((host) => (
                    <option key={host}>{host}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid xl:grid-cols-[minmax(250px,.8fr)_minmax(0,1.2fr)]">
              <div key={page} className="max-h-[680px] overflow-auto border-b border-slate-200 xl:border-r xl:border-b-0">
                <ul className="divide-y divide-slate-100">
                  {(connect ? items : visible).map((row) => (
                    <li key={row.id}>
                      <Link
                        href={leadLink(row.id)}
                        scroll={connect}
                        className={cn(
                          "block border-l-[3px] p-4 transition hover:bg-slate-50",
                          selected?.id === row.id
                            ? "border-orange-500 bg-orange-50/40"
                            : "border-transparent",
                        )}
                        aria-current={
                          selected?.id === row.id ? "true" : undefined
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold">
                            {row.name}
                          </span>
                          {connect ? !primaryLead(row) ? <span className="text-xs">{row.connect_source?.kind==="test"?"Internal test":"Linked"}</span> : <SalesBadge row={row}/> : <StatusBadge status={row.status} />}
                        </div>
                        <p className="mt-1 truncate text-[11px] font-medium text-blue-700">
                          {inquiryWebsite(row.page_url)}
                        </p>
                        <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-500">
                          {row.message}
                        </p>
                        <div className="mt-3 flex items-center justify-between text-[10px] text-slate-400">
                          <time dateTime={row.received_at}>
                            {formatWhen(row.received_at)}
                          </time>
                          <ChevronRight
                            className="size-3.5"
                            aria-hidden="true"
                          />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
                {connect && last > 1 && <nav aria-label="Lead pages" className="sticky bottom-0 flex items-center justify-between border-t border-slate-200 bg-white px-3 py-1 text-sm">
                  <button type="button" className="min-h-11 px-2 disabled:opacity-40" disabled={page===1} onClick={()=>setPageNumber(page-1)}>Previous</button>
                  <span aria-live="polite">{page} of {last}</span>
                  <button type="button" className="min-h-11 px-2 disabled:opacity-40" disabled={page===last} onClick={()=>setPageNumber(page+1)}>Next</button>
                </nav>}
                {!visible.length && (
                  <p className="p-8 text-center text-sm text-slate-500">
                    {rows.length
                      ? "No inquiries match these filters."
                      : "New website inquiries will appear here."}
                  </p>
                )}
              </div>
              {selected ? (
                <ChannelHistory key={selected.id} since={connect ? selected.received_at : ""}>
                <div className={cn("min-w-0 p-4 sm:p-5", connect && openLead && "max-xl:order-first")}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-semibold">{selected.name}</h2>
                      <p className="mt-1 break-all text-xs text-slate-500">
                        {selected.email ||
                          selected.phone ||
                          "Contact information not provided"}
                      </p>
                    </div>

                  </div>
                  <div className="my-4 flex flex-wrap gap-2">
                    {connect ? <SalesBadge row={selected}/> : <StatusBadge status={selected.status} />}
                    {phone && (
                      <a
                        href={preview ? undefined : phone} aria-disabled={preview || undefined}
                        title="Opens your device's phone app. The call shows your own number, not the business line, and isn't logged in Compass."
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-3 py-1 text-xs"
                      >
                        <Phone className="size-3" aria-hidden="true" /> Call
                        from my phone
                      </a>
                    )}
                    {email && (
                      <a
                        href={preview ? undefined : email} aria-disabled={preview || undefined}
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-3 py-1 text-xs"
                      >
                        <Mail className="size-3" aria-hidden="true" /> Open
                        email app
                      </a>
                    )}
                  </div>
                  {connect && repeats.has(selected.id) && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                    Another inquiry shares this email or phone. Review the requests before treating them as duplicates.
                  </p>}
                  {connect && <PreviewControls preview={preview}>
                  <SourceEditor readOnly={preview} key={selected.id+":"+(selected.connect_source?.revision??0)} lead={selected} rows={rows} leadLink={leadLink}/>
                  {connect && primaryLead(selected) && <SalesEditor readOnly={preview} key={selected.id+":"+(selected.connect_sale?.revision??0)+":"+selected.status_changed_at} lead={selected} rows={rows} now={now}/>}
                  {connect && <FollowupEditor readOnly={preview} key={selected.id + ":" + (selected.connect_followup?.revision ?? 0)} lead={selected} now={now} />}
                  </PreviewControls>}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <p className={smallLabel}>{connect ? "Original inquiry" : "Original website inquiry"}</p>
                    <p className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">
                      {selected.message}
                    </p>
                    <p className="mt-3 text-[10px] text-slate-400">
                      Received {formatWhen(selected.received_at)}
                    </p>
                  </div>
                  {connect && <h3 className="mt-5 font-semibold">Inbox</h3>}
                  <div className="mt-5 rounded-xl border border-slate-200">
                    <div
                      className="flex gap-1 border-b border-slate-200 p-2"
                      role="group"
                      aria-label="Reply channel"
                    >
                      {(
                        [
                          { key: "email", label: "Email", icon: Mail },
                          {
                            key: "sms",
                            label: "Text message",
                            icon: MessageSquare,
                          },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          aria-pressed={channel === item.key}
                          onClick={() => setChannel(item.key)}
                          className={cn(
                            "inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium",
                            channel === item.key
                              ? "bg-slate-100 text-slate-900"
                              : "text-slate-500",
                          )}
                        >
                          <item.icon className="size-3.5" aria-hidden="true" />
                          {item.label}
                        </button>
                      ))}
                    </div>
                    {channel === "email" ? (
                      <PreviewControls preview={preview}>
                        <MailboxThread readOnly={preview}
                          key={selected.id}
                          clientId={clientId}
                          inquiryId={selected.id}
                          recipient={selected.email}
                          connected={mailConnected}
                        />
                      </PreviewControls>
                    ) : (
                      <PreviewControls preview={preview}>
                        <LeadText readOnly={preview}
                          key={selected.id}
                          clientId={clientId}
                          inquiryId={selected.id}
                        />
                      </PreviewControls>
                    )}
                  </div>
                  <PreviewControls preview={preview}>
                    <LeadCalls readOnly={preview}
                      key={`calls:${selected.id}`}
                      clientId={clientId}
                      inquiryId={selected.id}
                    />
                  </PreviewControls>
                  <details className="mt-5 rounded-xl border border-slate-200 p-4">
                    <summary className="cursor-pointer text-sm font-semibold">
                      {connect ? "Internal notes" : "Follow-up and internal notes"}
                    </summary>
                    <div className="mt-4 space-y-5">
                      {!connect && !preview && <StatusControls
                        key={`status:${selected.id}`}
                        inquiryId={selected.id}
                        status={selected.status}
                        path={basePath}
                      />}
                      <p className="flex items-center gap-2 text-xs text-slate-500">
                        <StickyNote className="size-3.5" aria-hidden="true" />{" "}
                        Notes stay in the CRM and are not sent to the lead.
                      </p>
                      {!connect && notes.map((note) => (
                        <article
                          key={note.id}
                          className="rounded-lg bg-slate-50 p-3"
                        >
                          <p className="whitespace-pre-wrap break-words text-sm">
                            {note.body}
                          </p>
                          <p className="mt-2 text-[10px] text-slate-500">
                            {note.author_name} · {formatWhen(note.created_at)}
                          </p>
                        </article>
                      ))}
                      {!preview && <NoteForm
                        key={`note:${selected.id}`}
                        inquiryId={selected.id}
                        path={basePath}
                      />}
                      {!connect && <><p className={smallLabel}>Activity</p>
                      <ol className="space-y-2 border-l border-slate-200 pl-3">
                        {events.map((event) => (
                          <li key={event.id} className="text-xs text-slate-500">
                            {event.kind === "received"
                              ? "Inquiry received"
                              : event.kind === "note_added"
                                ? "Internal note added"
                                : `Status changed to ${event.to_status}`}
                            <span className="mt-1 block text-[10px] text-slate-400">
                              {event.actor_name || "Website"} ·{" "}
                              {formatWhen(event.created_at)}
                            </span>
                          </li>
                        ))}
                      </ol></>}
                    </div>
                  </details>
                  {connect && <LeadHistory lead={selected} notes={notes} events={events} />}
                </div>
                </ChannelHistory>
              ) : (
                <div className="grid min-h-64 place-items-center p-8 text-center text-sm text-slate-500">
                  <div>
                    <Inbox
                      className="mx-auto mb-3 size-8 text-slate-300"
                      aria-hidden="true"
                    />
                    Select an inquiry to review its details.
                  </div>
                </div>
              )}
            </div>
          </section>}
        </section>
      </div>
    </div>
  );
}
