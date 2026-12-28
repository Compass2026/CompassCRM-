"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { saveConnectSource } from "@/app/inquiry-actions";
import { breakdown, hints, primaryLead, route, sources } from "@/lib/connect-sources";
import { usd } from "@/lib/connect-sales";
import { formatWhen } from "@/lib/inquiries";
import type { InquiryRow } from "@/lib/inquiries-data";

const field="mt-1 block min-h-11 w-full min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-2";
type Links={rows:InquiryRow[];leadLink:(id:string)=>string};

export function SourceEditor({readOnly=false,lead,rows,leadLink}:Links & {readOnly?:boolean;lead:InquiryRow}){
  const review=lead.connect_source;
  const [kind,setKind]=useState<string>(review?.kind??"unreviewed");
  const [choice,setChoice]=useState<string>(review?.source??"auto");
  const [result,action,pending]=useActionState(saveConnectSource.bind(null,lead.id,review?.revision??0),null);
  const related=rows.filter(r=>r.id===review?.primary||r.connect_source?.primary===lead.id);
  const signals=hints(lead);
  const options=rows.filter(r=>r.id!==lead.id&&primaryLead(r));
  if(!review)return null;
  return <section aria-label="Lead source" className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 text-sm">
    <h3 className="font-semibold">Lead source</h3>
    <p className="mt-2">Received by {route(lead).toLowerCase()}</p>
    <p className="mt-1 text-slate-600">{signals.map(h=>h.via+" · "+sources[h.source]).join(" / ")||"No tracking evidence on this inquiry."}</p>
    {related.map(row=><Link key={row.id} href={leadLink(row.id)} className="block py-2 font-medium text-blue-800 underline">
      {review.primary?"Primary job":"Linked inquiry"} · {row.name} · {formatWhen(row.received_at)}</Link>)}
    <form action={readOnly ? undefined : action} onSubmit={readOnly ? event => event.preventDefault() : undefined} className="mt-3 grid min-w-0 grid-cols-1 gap-3">
      <label>How did they find you?
        <select className={field} name="source" value={choice} onChange={e=>setChoice(e.target.value)}>
          <option value="auto">Use tracking evidence</option>
          {Object.entries(sources).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      {choice!=="auto"&&<label>How do you know?
        <select className={field} name="evidence" defaultValue={review.evidence==="reported"?"reported":"reviewed"}>
          <option value="reviewed">My review</option><option value="reported">Customer told me</option>
        </select></label>}
      <label>Count this inquiry as
        <select name="kind" className={field} value={kind} onChange={e=>setKind(e.target.value)}>
          <option value="unreviewed">Independent lead</option>
          <option value="opportunity">Qualified opportunity</option>
          <option value="linked">Another contact for an existing job</option>
          <option value="test">Internal test</option>
        </select>
      </label>
      {kind==="linked"&&<label>Primary job
        <select className={field} name="primary" required defaultValue={review.primary??""}>
          <option value="">Choose a job</option>
          {options.map(r=><option value={r.id} key={r.id}>{r.name} · {formatWhen(r.received_at)} · {r.service_type||route(r)}</option>)}
        </select>
        <span className="block mt-1 text-slate-600">Keep both histories. Only the primary job counts toward sales.</span>
      </label>}
      {kind==="test"&&<p className="text-amber-900">Test inquiries stay in Leads and are excluded from performance.</p>}
      <button disabled={pending} className="min-h-11 justify-self-start rounded-lg bg-[#102641] px-4 font-semibold text-white">
        {pending?"Saving…":"Save source"}</button>
      {result&&!result.ok&&<p role="alert" className="text-red-800">{result.message}</p>}
    </form>
  </section>;
}

export function SourceReport({rows,received,booked,leadLink}:Links & {received:InquiryRow[];booked:InquiryRow[]}){
  const [by,setBy]=useState<"acquisition"|"intake">("acquisition");
  const report=breakdown(rows,received,booked);
  // The website breakdown is always visible above. Wait for attribution or
  // a real booking before showing a separate revenue breakdown.
  if (!booked.length && !report.acquisition.some(b=>b.label!==sources.unknown)) return null;
  const data=report[by];
  const first=by==="acquisition";
  return <section aria-label="Revenue by source" className="mt-5 min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">Revenue by source</h2>
      <div className="flex rounded-xl bg-slate-100 p-1 text-sm">
        {(["acquisition","intake"] as const).map(key=><button type="button" key={key} aria-pressed={key===by}
          onClick={()=>setBy(key)} className="min-h-11 rounded-lg px-3 font-medium aria-pressed:bg-[#102641] aria-pressed:text-white">
          {key==="acquisition"?"How they found you":"How they reached you"}</button>)}
      </div>
    </div>
    <p className="my-3 text-sm text-slate-600">{first?"Missing or conflicting evidence stays Unknown until reviewed.":"Calls and forms count separately. A job is credited once to its primary inquiry."}</p>
    {data.length?<div className="divide-y divide-slate-100">
      {data.map(b=><div key={b.label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-3 text-sm">
        <div className="min-w-0"><strong>{b.label}</strong>
          <p className="text-slate-600">{b.received} {first?"leads":"contacts"} · {b.qualified} qualified · {b.wins} won</p></div>
        <span className="font-semibold tabular-nums text-emerald-800">{usd(b.booked)}</span>
        {b.wins>0&&<details className="col-span-2">
          <summary className="cursor-pointer py-1 text-blue-800">View jobs</summary>
          {b.leads.map(r=><Link className="flex justify-between gap-3 py-2 text-blue-800" key={r.id} href={leadLink(r.id)}>
            <span className="truncate">{r.name}</span><span>{usd(r.connect_sale?.agreed??0)}</span></Link>)}
        </details>}
      </div>)}
    </div>:<p className="text-sm">No customer inquiries or bookings this month.</p>}
    <p className="mt-3 text-xs text-slate-600">Leads and qualifications follow the primary inquiry month. Jobs and booked value follow the win date. Payments and ad spend are not tracked here.</p>
  </section>;
}
