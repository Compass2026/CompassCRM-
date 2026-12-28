"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { saveConnectSale } from "@/app/inquiry-actions";
import type { InquiryRow } from "@/lib/inquiries-data";
import { centralDay } from "@/lib/connect-followups";
import { salesStage, stageNames, stages, usd, salesSummary } from "@/lib/connect-sales";

const input="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm";
const panel="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm";
const colors={
  new:"bg-orange-50 text-orange-900", contacted:"bg-blue-50 text-blue-900",
  estimate:"bg-indigo-50 text-indigo-900", won:"bg-emerald-50 text-emerald-900",
  lost:"bg-rose-50 text-rose-900", closed:"bg-slate-100 text-slate-700",
};
export function SalesBadge({row}:{row:InquiryRow}) {
  const stage=salesStage(row);
  return <span className={"rounded-md px-2 py-1 text-xs font-semibold "+colors[stage]}>{stageNames[stage]}</span>;
}

const dollars=(n?:number|null)=>n==null?"":(n/100).toFixed(2);
export function SalesEditor({readOnly=false,lead,rows,now}:{readOnly?:boolean;lead:InquiryRow;rows:InquiryRow[];now:number}) {
  const saved=lead.connect_sale;
  const initial=salesStage(lead);
  const [stage,setStage]=useState<string>(initial==="closed"?"":initial);
  const [estimate,setEstimate]=useState(dollars(saved?.estimate));
  const [agreed,setAgreed]=useState(dollars(saved?.agreed));
  const [reason,setReason]=useState(saved?.reason??"");
  const today=centralDay(now);
  const [date,setDate]=useState(saved?.outcome??today);
  const [state,action,pending]=useActionState(saveConnectSale.bind(null,lead.id,saved?.revision??0,lead.status,lead.status_changed_at),null);
  const outcome=stage==="won"||stage==="lost";
  const prior=stage==="won"&&rows.some(r=>r.id!==lead.id&&salesStage(r)==="won"&&(
    (lead.phone_e164&&lead.phone_e164===r.phone_e164)||
    (lead.email?.trim()&&lead.email.trim().toLowerCase()===r.email?.trim().toLowerCase())));
  return <section aria-label="Lead sales" className={panel+" mt-4"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Sales</h3>
      <SalesBadge row={lead}/>
    </div>
    {initial==="closed"&&<p className="mt-2 text-sm text-slate-600">No outcome recorded. Verify the result before counting this lead as won or lost.</p>}
    <form action={readOnly ? undefined : action} onSubmit={readOnly ? event => event.preventDefault() : undefined} className="mt-3 text-xs font-medium">
      <fieldset disabled={pending} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="min-w-0">Sales stage
          <select name="stage" className={input} required value={stage} onChange={e=>setStage(e.target.value)}>
            {initial==="closed"&&<option value="" disabled>Choose an outcome or reopen</option>}
            {stages.map(s=><option key={s} value={s}>{stageNames[s]}</option>)}
          </select>
        </label>
        <label className="min-w-0">Estimate ($)
          <input className={input} name="estimate" inputMode="decimal" required={stage==="estimate"}
            value={estimate} onChange={e=>setEstimate(e.target.value)} placeholder={stage==="estimate"?"0.00":"Optional"}/>
        </label>
        {stage==="won"&&<label className="min-w-0">Agreed amount ($)
          <input className={input} name="agreed" inputMode="decimal" required placeholder="0.00"
            value={agreed} onChange={e=>setAgreed(e.target.value)}/></label>}
        {stage==="lost"&&<label className="min-w-0">Reason lost
          <input className={input} name="reason" required maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
        {outcome&&<label className="min-w-0">Outcome date (Central)
          <input className={input} name="outcome" type="date" min={centralDay(Date.parse(lead.received_at))} max={today}
            required value={date} onChange={e=>setDate(e.target.value)}/></label>}
        {prior&&<label className="flex items-center gap-3 rounded-lg bg-amber-50 p-3 text-amber-900 sm:col-span-2">
          <input type="checkbox" className="size-5 shrink-0" required name="distinct" value="yes"/>
          Another win shares this phone or email. I confirm this is a separate job.</label>}
      </fieldset>
      {initial==="won"&&stage!=="won"&&<p className="mt-3 text-amber-900">Saving removes this win from booked revenue.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button disabled={!stage||pending} className="min-h-11 rounded-lg bg-[#102641] px-4 text-sm font-semibold text-white disabled:opacity-50">
          {pending?"Saving…":lead.status==="closed"&&!outcome&&stage?"Reopen lead":"Save sales"}</button>
        {state&&!state.ok ? <span role="alert" className="text-red-800">{state.message}</span> :
          <span className="text-slate-600">{outcome?"Closing pauses reminders.":"Open leads keep their reminders."}</span>}
      </div>
    </form>
  </section>;
}

export function SalesPipeline({rows,leadLink,browse}:{rows:InquiryRow[];leadLink:(id:string)=>string;browse:(stage:string)=>void}) {
  const {outstanding}=salesSummary(rows,[],"");
  const legacy=rows.filter(r=>salesStage(r)==="closed");
  return <section aria-label="Lead pipeline">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-600">Open estimates <strong className="ml-1 text-lg text-slate-950">{usd(outstanding)}</strong></p>
      {!!legacy.length&&<button className="min-h-11 text-sm font-semibold text-blue-800" onClick={()=>browse("closed")}>
        Review unclassified closures ({legacy.length})</button>}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {stages.map(stage=>{
        const group=rows.filter(r=>salesStage(r)===stage);
        const total=group.reduce((v,r)=>v+(stage==="won"?r.connect_sale?.agreed??0:r.connect_sale?.estimate??0),0);
        return <div key={stage} className={panel}>
          <button onClick={()=>browse(stage)} className={"min-h-11 w-full rounded-xl p-2 text-left text-sm font-semibold "+colors[stage]}>
            {stageNames[stage]} ({group.length})
            {(stage==="won"||stage==="estimate")&&<span className="block break-words text-xs">{usd(total)}</span>}
          </button>
          <ul className="divide-y divide-slate-100">{group.slice(0,6).map(r=><li key={r.id}>
            <Link href={leadLink(r.id)} onClick={()=>browse("")} className="block py-3 text-sm hover:text-blue-800">
              <p className="truncate font-semibold">{r.name}</p>
              <p className="truncate text-xs text-slate-600">{r.service_type||r.message}</p>
              {stage==="won"&&<p className="mt-1 break-words text-xs text-emerald-800">{usd(r.connect_sale?.agreed??0)} · {r.connect_sale?.outcome}</p>}
              {stage==="estimate"&&<p className="mt-1 break-words text-xs">{usd(r.connect_sale?.estimate??0)}</p>}
              {stage==="lost"&&<p className="mt-1 truncate text-xs">{r.connect_sale?.reason}</p>}
            </Link>
          </li>)}</ul>
          {!group.length&&<p className="pt-3 text-xs text-slate-500">No leads here yet.</p>}
          {group.length>6&&<button className="min-h-11 text-sm font-semibold text-blue-800" onClick={()=>browse(stage)}>View all {group.length}</button>}
        </div>;
      })}
    </div>
  </section>;
}
