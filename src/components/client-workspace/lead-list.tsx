"use client";
import Link from "next/link";
import { CalendarPlus, ChevronRight, FileText, Mail, MessageSquare, Phone, Repeat2, Search } from "lucide-react";
import { inquiryWebsite } from "@/lib/client-workspace";
import { dueLabel, pageOf, type Followup } from "@/lib/connect-followups";
import { salesStage } from "@/lib/connect-sales";
import { primaryLead, route } from "@/lib/connect-sources";
import type { InquiryRow } from "@/lib/inquiries-data";
import { SalesBadge } from "./sales";
import {CONNECT_LEGACY_TIMEZONE} from "@/lib/connect-business-time";

const tabs = [
  ["","All leads"],["new","New"],["contacted","Contacted"],["due","Follow-up due"],
  ["estimate","Estimates"],["won","Won"],["lost","Lost"],["closed","Unclassified"],
] as const;

export function inStage(row: InquiryRow, stage:string, today:string) {
  if (!stage) return true;
  if (stage==="due") return row.connect_source?.kind!=="test" && row.status!=="closed" &&
    !!row.connect_followup && row.connect_followup.action!=="completed" && row.connect_followup.due<=today;
  return primaryLead(row) && salesStage(row)===stage;
}

export function listLabel(stage:string) {
  return tabs.find(([code])=>code===stage)?.[1] ?? "Leads";
}

export function initials(name:string) {
  return name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase() || "?";
}

export function intakeLabel(r:InquiryRow) {
  return route(r)==="Phone call"?"Business line":inquiryWebsite(r.page_url);
}

function shortDate(value:string,timeZone:string) {
  return new Date(value).toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone});
}

const select="min-h-11 min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 text-sm";
const cols="xl:grid xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1.28fr)_minmax(0,.86fr)_minmax(0,.94fr)_minmax(0,1fr)_166px] xl:items-center xl:gap-3";

type Props={
  candidates:InquiryRow[]; matches:InquiryRow[]; visible: InquiryRow[]; repeats:Set<string>; today:string; timeZone?:string;
  status:string; setStatus:(s:string)=>void; intake:string; setIntake:(s:string)=>void;
  query:string; setQuery:(s:string)=>void; website:string; websites:string[]; setWebsite:(s:string)=>void;
  month:string; clearMonth:()=>void; repeatOnly:boolean; toggle:()=>void; reset:()=>void;
  pageNumber:number; setPage:(n:number)=>void; leadLink:(id:string)=>string;
};

function Reminder({active,today,href}:{active:Followup|null;today:string;href:string}) {
  return <Link href={href+"#next-followup"} className={"inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold hover:underline "+(active && active.due<today?"text-red-800":"text-blue-800")}>
    <CalendarPlus className="size-4 shrink-0" aria-hidden/>{active?dueLabel(active.due,today):"Schedule"}
  </Link>;
}

export function LeadList({candidates,matches,visible,repeats,today,timeZone=CONNECT_LEGACY_TIMEZONE,status,setStatus,intake,setIntake,
  query,setQuery,website,websites,setWebsite,month,clearMonth,repeatOnly,toggle,reset,pageNumber,setPage,leadLink}:Props) {
  const {page,last,items}=pageOf(visible,pageNumber);
  const count=matches.filter(r=>repeats.has(r.id)).length;
  return <section aria-label="Lead workspace" className="min-w-0">
    <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Filter by status">
      {tabs.map(([code,label])=><button type="button" key={code} onClick={()=>setStatus(code)}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold aria-pressed:border-[#102641] aria-pressed:bg-[#102641] aria-pressed:text-white"
        aria-pressed={status===code}>{label}
        <span className={"rounded-lg px-2 py-1 text-xs "+(status===code?"bg-white/15":"bg-slate-100 text-slate-600")}>
          {candidates.filter(r=>inStage(r,code,today)).length}
        </span>
      </button>)}
    </div>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 p-3 sm:p-5">
        <label className={select+" flex min-w-40 flex-1 items-center gap-2"}>
          <Search className="size-4 shrink-0 text-slate-500" aria-hidden/>
          <input aria-label="Search leads" placeholder="Search name, email, phone or request" value={query}
            onChange={e=>setQuery(e.target.value)} className="min-w-0 flex-1 py-2"/>
        </label>
        <select className={select+" sm:max-w-60"} aria-label="Filter by website" value={website} onChange={e=>setWebsite(e.target.value)}>
          <option value="">All websites</option>
          {websites.map(host=><option key={host} value={host}>{host}</option>)}
        </select>
        <select className={select} aria-label="Filter by channel" value={intake} onChange={e=>setIntake(e.target.value)}>
          <option value="">All channels</option><option>Website form</option><option>Phone call</option><option>Other</option>
        </select>
        <button type="button" aria-pressed={repeatOnly} onClick={toggle}
          className={select+" inline-flex items-center gap-2 font-medium text-blue-800 aria-pressed:bg-blue-100"}>
          <Repeat2 className="size-4" aria-hidden/>Repeat contacts ({count})
        </button>
        {month && <button className={select+" text-blue-800"} type="button" onClick={clearMonth}>{month} ×</button>}
        {!!(query||status||website||intake||repeatOnly||month)&&<button className="min-h-11 px-2 text-sm text-blue-800" type="button" onClick={reset}>Clear filters</button>}
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-y border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-600">
        <span aria-live="polite">{visible.length} matching</span>
        <span>{status==="due"?"Earliest due first":"Newest first"} · Repeat contacts share a phone or email</span>
      </div>
      <div className={cols+" hidden px-5 py-3 text-xs font-semibold uppercase tracking-wider text-slate-600"} aria-hidden>
        <span>Customer &amp; request</span><span>Received via</span><span>Stage</span><span>Last contact</span><span>Follow-up</span><span>Quick actions</span>
      </div>
      <ul className="grid gap-3 bg-slate-50 p-2 sm:grid-cols-2 xl:block xl:bg-white xl:p-0">
        {items.map(row=>{
          const href=leadLink(row.id);
          const lastContact=row.connect_source?.lastContact;
          const call=route(row)==="Phone call";
          const Icon=call?Phone:FileText;
          const f=row.connect_followup;
          const repeat=repeats.has(row.id);
          const method=route(row);
          return <li key={row.id} className={cols+" grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-1 gap-y-2 rounded-xl border border-slate-200 bg-white p-3 hover:bg-blue-50/50 xl:rounded-none xl:border-x-0 xl:border-b-0 xl:px-5"}>
            <Link href={href} className="col-span-2 flex min-w-0 items-center gap-3 xl:col-span-1">
              <span aria-hidden className={"grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold "+(call?"bg-teal-50 text-teal-800":"bg-blue-100 text-blue-800")}>{initials(row.name)}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5"><span className="truncate font-semibold hover:underline">{row.name}</span>
                  {repeat&&<Repeat2 aria-label="Repeat contact" className="size-4 shrink-0 text-blue-800"/>}</div>
                <p className="line-clamp-2 break-words text-sm text-slate-600">{row.service_type||row.message||method}</p>
              </div>
              <ChevronRight aria-hidden className="size-4 shrink-0 xl:hidden"/>
            </Link>
            <div className="min-w-0 text-xs">
              <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium"><Icon aria-hidden className="size-4 shrink-0 text-slate-500"/>
                <span className="break-all">{intakeLabel(row)}</span></div>
              <span className="text-slate-600">{shortDate(row.received_at,timeZone)} · {method}</span>
            </div>
            <div className="min-w-0 max-w-28 text-xs xl:max-w-none">{primaryLead(row)?<SalesBadge row={row}/>:row.connect_source?.kind==="test"?"Internal test":"Linked"}</div>
            <p className="col-span-2 text-xs text-slate-600 xl:col-span-1"><span className="xl:sr-only">Last contact · </span>
              {lastContact?lastContact.method+" · "+shortDate(lastContact.at,timeZone):"No contact logged"}</p>
            <div className="min-w-0">{row.status!=="closed" && row.connect_source?.kind!=="test"?
              <Reminder active={f&&f.action!=="completed"?f:null} today={today} href={href}/>:<span className="text-xs text-slate-500">Paused</span>}</div>
            <div className="flex flex-wrap items-center gap-1">
              {([{icon:Phone,name:"Call",tool:"call",available:row.phone_e164},
                {icon:MessageSquare,name:"Text",tool:"sms",available:row.phone_e164},
                {icon:Mail,name:"Email",tool:"email",available:row.email}]).map(({icon:Action,name,tool,available})=>
                available?<Link key={tool} prefetch={false} title={name+" options"} aria-label={name+" options for "+row.name}
                  className={"grid size-11 place-items-center rounded-xl hover:ring-2 "+(tool==="call"?"bg-teal-50 text-teal-800":"bg-blue-50 text-blue-800")}
                  href={href+"&tool="+tool+(tool==="call"?"#business-phone":"#conversation")}><Action className="size-5"/></Link>
                :<span key={tool} title={name+" unavailable"} className="grid size-11 place-items-center text-slate-300"><Action className="size-5"/></span>)}
              <Link className="hidden xl:block" aria-label={"Open record for "+row.name} href={href}><ChevronRight className="size-4 text-slate-500"/></Link>
            </div>
          </li>;
        })}
      </ul>
      {!visible.length&&<p className="p-8 text-center text-sm text-slate-600">No inquiries match these filters.</p>}
      {last>1&&<nav aria-label="Lead pages" className="flex items-center justify-between border-t border-slate-100 p-3 text-sm">
        <button type="button" disabled={page===1} className="min-h-11 px-3 disabled:opacity-40" onClick={()=>setPage(page-1)}>Previous</button>
        <span>{page} of {last}</span>
        <button type="button" disabled={page===last} className="min-h-11 px-3 disabled:opacity-40" onClick={()=>setPage(page+1)}>Next</button>
      </nav>}
    </div>
  </section>;
}
