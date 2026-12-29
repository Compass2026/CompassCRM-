"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { saveConnectFollowup } from "@/app/inquiry-actions";
import { centralDay, dueLabel, leadHistory, reminders } from "@/lib/connect-followups";
import type { InquiryRow, NoteRow, EventRow } from "@/lib/inquiries-data";
import { useChannelHistory } from "./channel-history";
import {businessZoneLabel,CONNECT_LEGACY_TIMEZONE,formatConnectWhen} from "@/lib/connect-business-time";

const card = "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const input = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm";
const linkStyle = "min-h-11 text-sm font-semibold text-blue-800 hover:underline";

export function useToday(now: number,timeZone=CONNECT_LEGACY_TIMEZONE) {
  const [clock,setClock]=useState(now);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()),60000);
    return () => clearInterval(timer);
  },[]);
  return centralDay(clock,timeZone);
}

export function FollowupQueue({rows,today,onOpen,leadLink,upcoming=false}:{
  rows: InquiryRow[]; today:string; onOpen:()=>void; leadLink:(id:string)=>string; upcoming?:boolean;
}) {
  const [expanded,setExpanded] = useState(false);
  const active = reminders(rows);
  const all = active.filter(r => (r.connect_followup.due > today) === upcoming);
  if (!all.length) return upcoming && !active.length
    ? <span className="text-sm text-slate-600">No follow-ups scheduled</span> : null;
  const late = all.filter(r => r.connect_followup.due < today).length;
  const list = <>
    <ul className="mt-2 divide-y divide-slate-100">
      {(expanded ? all : all.slice(0,4)).map(({id,name,connect_followup:f}) => <li key={id}>
        <Link href={leadLink(id)} onClick={onOpen} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-blue-800">
          <div className="min-w-0 break-words"><p className="font-semibold">{name}</p><p className="text-sm text-slate-600">{f.task}</p></div>
          <time dateTime={f.due} className={f.due<=today ? "text-sm font-semibold text-orange-800" : "text-sm text-slate-600"}>{dueLabel(f.due,today)}</time>
        </Link>
      </li>)}
    </ul>
    {all.length > 4 && <button type="button" className={linkStyle} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded ? "Show fewer" : "View all follow-ups"}
    </button>}
  </>;
  if (upcoming) return <details className="min-w-0 text-sm">
    <summary className="cursor-pointer py-3 font-medium text-blue-800">Upcoming follow-ups ({all.length})</summary>
    {list}
  </details>;
  return <section aria-label="Scheduled follow-ups" className={card+" mb-5"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Follow-ups due ({all.length})</h2>
      {late > 0 && <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-900">{late} overdue</span>}
    </div>
    {list}
  </section>;
}

export function FollowupEditor({readOnly=false,lead,now,timeZone=CONNECT_LEGACY_TIMEZONE}:{readOnly?:boolean;lead:InquiryRow;now:number;timeZone?:string}) {
  const f = lead.connect_followup;
  const active = f && f.action !== "completed";
  const closed = lead.status === "closed";
  const today = useToday(now,timeZone);
  const [state,action,pending] = useActionState(
    saveConnectFollowup.bind(null,lead.id,f?.revision ?? 0), null);
  return <section className={card+" my-4 bg-slate-50"} aria-label="Lead follow-up">
    <h3 className="font-semibold">Next follow-up</h3>
    {active && <p className="mt-1 break-words text-sm"><strong>{dueLabel(f.due,today)}</strong> · {f.task}</p>}
    {closed && <p className="mt-1 text-sm">Reminders pause while this lead is closed. Reopen it to schedule a follow-up.</p>}
    {!active && f && <p className="mt-1 text-sm text-green-800" role="status">Follow-up completed.</p>}
    <form action={readOnly ? undefined : action} onSubmit={readOnly ? event => event.preventDefault() : undefined} className="mt-2 space-y-3">
      {!closed && <>
        <label className="block text-xs font-medium">Next step
          <input className={input} name="task" required maxLength={160} placeholder="Call about the estimate" defaultValue={active ? f.task : ""} />
        </label>
        <label className="block min-w-0 text-xs font-medium">Due date ({businessZoneLabel(timeZone)})
          <input className={input} type="date" min="2000-01-01" max="2100-12-31" required name="due" defaultValue={active ? f.due : today} />
        </label>
      </>}
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {!closed && <button className="min-h-11 rounded-lg bg-[#102641] px-4 text-sm font-semibold text-white disabled:opacity-50"
          type="submit" name="action" value={active ? "rescheduled" : "scheduled"} disabled={pending}>
          {active ? "Reschedule" : "Schedule follow-up"}
        </button>}
        {active && <button type="submit" name="action" value="completed" formNoValidate disabled={pending}
          className={linkStyle}>Mark complete</button>}
      </div>
      {state && <p role="status" className={state.ok ? "text-sm text-green-800" : "text-sm text-red-800"}>{state.message}</p>}
    </form>
  </section>;
}

export function LeadHistory({lead,notes,events,timeZone=CONNECT_LEGACY_TIMEZONE}: {readOnly?:boolean;lead:InquiryRow;notes:NoteRow[];events:EventRow[];timeZone?:string}) {
  const channels = useChannelHistory();
  const items = leadHistory({...lead,connect_activity:[
    ...(lead.connect_activity ?? []), ...(channels.calls ?? []), ...(channels.mail ?? []), ...(channels.texts ?? []),
  ]},notes,events);
  return <section className="mt-5" aria-label="Lead activity">
    <h3 className="font-semibold">Activity history</h3>
    {(!channels.mail || !channels.calls) && <p className="mt-2 text-xs text-slate-600">Some activity is unavailable. Open the email or call controls to check the latest history.</p>}
    <ol className="ml-1.5 mt-3 border-l border-slate-200">
      {items.map((item,index)=><li key={index} className="relative pb-4 pl-4 text-sm">
        <span aria-hidden className="absolute top-1.5 -left-1 size-2 rounded-full bg-blue-600" />
        <p className="font-medium">{item.label}</p>
        <p className="whitespace-pre-wrap break-words text-slate-600">{item.detail}</p>
        <time className="text-xs text-slate-500" dateTime={item.at}>{formatConnectWhen(item.at,timeZone)}</time>
      </li>)}
    </ol>
  </section>;
}
