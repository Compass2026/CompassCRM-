"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, History, Lock, Mail, MessageSquare, Phone, Repeat2 } from "lucide-react";
import { NoteForm } from "@/components/inquiries/inquiry-forms";
import type { InquiryRow, NoteRow, EventRow } from "@/lib/inquiries-data";
import { primaryLead, route } from "@/lib/connect-sources";
import {CONNECT_LEGACY_TIMEZONE,formatConnectWhen} from "@/lib/connect-business-time";
import { initials, intakeLabel, listLabel } from "./lead-list";
import { ChannelHistory } from "./channel-history";
import { SalesBadge, SalesEditor } from "./sales";
import { FollowupEditor, LeadHistory } from "./followups";
import { SourceEditor } from "./sources";
import { LeadCalls, LeadText } from "./phone";
import { MailboxThread } from "./mailbox";
import { matchingContacts } from "@/lib/connect-followups";

const panel="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const action="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-blue-800 hover:bg-blue-50";
const link="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-blue-800 hover:underline";
const channels=[
  {id:"email",label:"Email",icon:Mail},
  {id:"sms",label:"Text message",icon:MessageSquare},
  {id:"call",label:"Calls",icon:Phone},
] as const;

export function LeadRecord({lead,rows,visible,basePath,leadLink,now,timeZone=CONNECT_LEGACY_TIMEZONE,preview,notes,events,connected,stage,tool,showPhone,openPipeline,onStep}:{
  lead:InquiryRow; rows:InquiryRow[]; visible:InquiryRow[]; basePath:string; leadLink:(id:string)=>string;
  now:number; timeZone?:string; preview:boolean; notes:NoteRow[]; events:EventRow[]; connected:boolean; stage:string;
  tool:string|null; showPhone:()=>void; openPipeline:()=>void; onStep:(index:number)=>void;
}){
  const [channel,setChannel]=useState(tool==="sms"||tool==="call"?tool:lead.email?"email":"sms");
  const index=visible.findIndex(r=>r.id===lead.id);
  const related=matchingContacts(lead,rows);
  const common={clientId:lead.client_id,inquiryId:lead.id,readOnly:preview};
  const group=stage==="new"?"new leads":stage?listLabel(stage).toLowerCase():"leads";
  return <ChannelHistory since={lead.received_at}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <Link href={basePath} className={link}><ArrowLeft className="size-4"/>Back to {visible.length} {group}</Link>
      {index>=0&&<div className="flex items-center gap-2 text-sm text-slate-600">
        <span>{index+1} of {visible.length}</span>
        {[-1,1].map(delta=>{
          const next=visible[index+delta];
          const Icon=delta<0?ChevronLeft:ChevronRight;
          const label=delta<0?"Previous lead":"Next lead";
          return next?<Link key={delta} href={leadLink(next.id)} aria-label={label} onClick={()=>onStep(index+delta)} className="grid size-11 place-items-center rounded-xl hover:bg-blue-100">
            <Icon className="size-5"/></Link>:<button className="grid size-11 place-items-center text-slate-300" key={delta} disabled aria-label={label}><Icon className="size-5"/></button>;
        })}
      </div>}
    </div>
    <header className="mb-5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-blue-100 text-lg font-bold text-blue-800 sm:size-16">{initials(lead.name)}</span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight sm:text-3xl">{lead.name}</h1>
            {primaryLead(lead)?<SalesBadge row={lead}/>:<span className="text-sm">{lead.connect_source?.kind==="test"?"Internal test":"Linked inquiry"}</span>}
          </div>
          <p className="mt-1 break-words text-sm text-slate-600">{[lead.location,lead.phone||lead.phone_e164,lead.email].filter(Boolean).join(" · ")||"No contact information"}</p>
        </div>
      </div>
      <div className="flex w-full flex-wrap gap-2 sm:w-auto">
        <a href="#business-phone" className={action+" flex-1 !border-blue-800 !bg-blue-800 !text-white"} onClick={()=>{setChannel("call");showPhone();}}>
          <Phone className="size-4"/>Call</a>
        <a href="#conversation" className={action+" flex-1"} onClick={()=>setChannel("sms")}><MessageSquare className="size-4"/>Text</a>
        <a href="#conversation" className={action+" flex-1"} onClick={()=>setChannel("email")}><Mail className="size-4"/>Email</a>
      </div>
    </header>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.72fr)_minmax(340px,1fr)]">
      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
        <section className={panel} aria-label="Original inquiry">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold"><FileText className="size-5 text-blue-800"/>Original inquiry</h2>
            <time className="text-xs text-slate-600" dateTime={lead.received_at}>{formatConnectWhen(lead.received_at,timeZone)}</time>
          </div>
          {lead.service_type&&<h3 className="mb-2 break-words text-xl font-semibold">{lead.service_type}</h3>}
          <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words leading-6">{lead.message}</p>
          <p className="mt-3 break-words text-sm text-blue-800">{route(lead)} · {intakeLabel(lead)}{lead.budget?" · "+lead.budget:""}</p>
        </section>
        {!!related.length&&<details className="rounded-xl border border-amber-200 bg-amber-50 px-4 text-sm">
          <summary className="cursor-pointer py-3 font-medium"><Repeat2 className="mr-2 inline size-4"/>{related.length} other {related.length===1?"inquiry shares":"inquiries share"} this phone or email</summary>
          <p>Review each request before linking it to a job. Shared details alone never merge leads.</p>
          {related.map(r=><Link key={r.id} href={leadLink(r.id)} className="block break-words py-3 font-semibold text-blue-800">{r.name} · {r.service_type||route(r)} · {formatConnectWhen(r.received_at,timeZone)}</Link>)}
        </details>}
        <section className={panel+" scroll-mt-4"} id="conversation">
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="text-lg font-semibold">Inbox</h2>
            <span className="text-xs text-slate-600">{lead.connect_source?.lastContact?
              lead.connect_source.lastContact.method+" · "+formatConnectWhen(lead.connect_source.lastContact.at,timeZone):"No contact logged"}</span>
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-x-3 border-b border-slate-100" role="group" aria-label="Reply channel">
            {channels.map(({id,label,icon:Icon})=><button type="button" key={id} aria-pressed={channel===id} onClick={()=>setChannel(id)}
              className="inline-flex min-h-11 items-center gap-1 border-b-2 border-transparent text-sm font-medium text-slate-600 aria-pressed:border-blue-800 aria-pressed:text-blue-800">
              <Icon className="size-4"/>{label}</button>)}
            <a className={link} href="#lead-history"><History className="size-4"/>Activity</a>
          </div>
          <fieldset disabled={preview} className="min-w-0 disabled:[&_button]:opacity-50">
            <div hidden={channel!=="email"}><MailboxThread {...common} recipient={lead.email} connected={connected}/></div>
            <div hidden={channel!=="sms"}><LeadText {...common}/></div>
            <div hidden={channel!=="call"}>
              <a className={link} href="#business-phone" onClick={showPhone}>Business phone controls</a>
              <LeadCalls {...common}/>
            </div>
          </fieldset>
        </section>
      </div>
      <aside className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {primaryLead(lead)&&<div>
          <fieldset disabled={preview} className="min-w-0"><SalesEditor key={(lead.connect_sale?.revision??0)+":"+lead.status_changed_at} readOnly={preview} lead={lead} rows={rows} now={now} timeZone={timeZone}/></fieldset>
          <button type="button" className={link} onClick={openPipeline}>View pipeline</button>
        </div>}
        <fieldset id="next-followup" disabled={preview} className="min-w-0 scroll-mt-4">
          <FollowupEditor key={lead.connect_followup?.revision??0} readOnly={preview} lead={lead} now={now} timeZone={timeZone}/>
        </fieldset>
        <details className={panel}>
          <summary className="cursor-pointer font-semibold"><Lock className="mr-2 inline size-4"/>Internal notes ({notes.length})</summary>
          <p className="my-3 text-xs text-slate-500">Notes stay in Compass and are never sent to the lead.</p>
          {notes.map(n=><article key={n.id} className="mb-3 rounded-lg bg-slate-50 p-3 text-sm">
            <p className="whitespace-pre-wrap break-words">{n.body}</p>
            <p className="text-xs text-slate-500">{n.author_name} · {formatConnectWhen(n.created_at,timeZone)}</p>
          </article>)}
          {!preview&&<NoteForm inquiryId={lead.id} path={basePath}/>}
        </details>
        <fieldset disabled={preview} className="min-w-0">
          <SourceEditor key={lead.connect_source?.revision??0} readOnly={preview} lead={lead} rows={rows} leadLink={leadLink}/>
        </fieldset>
      </aside>
      <div id="lead-history" className={panel+" scroll-mt-4 lg:col-start-1 lg:row-start-2"}>
        <LeadHistory lead={lead} notes={notes} events={events} timeZone={timeZone}/>
      </div>
    </div>
  </ChannelHistory>;
}
