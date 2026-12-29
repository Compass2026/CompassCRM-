"use client";
import {useActionState,useState} from "react";
import {runContactImport,type ContactImportState} from "./actions";
const button="min-h-12 rounded-xl bg-[#E65C16] px-5 py-3 font-bold text-[#112847] disabled:opacity-50";
const card="rounded-2xl border border-[#c2d4ea] bg-white p-5 shadow-sm";
const labels={ready:"Ready",duplicate:"Duplicate",review_conflict:"Review conflict",invalid:"Invalid"};
const reasons:Record<string,string>={
  invalid_or_missing_identity:"Missing or malformed name, email or phone",
  overlapping_batch_identity:"Conflicting rows in this CSV",
  multiple_existing_contacts:"Identifiers match more than one existing contact",
  existing_identity_not_confirmed:"Existing contact has a different or unconfirmed identifier",
  identical_batch_row:"Identical earlier row in this CSV",
  existing_contact:"Existing contact; unchanged",
  new_contact:"New contact",
};

export default function ContactImportForm({clientId}:{clientId:string}){
  const initial:ContactImportState={kind:"idle"};
  const [state,dispatch,pending]=useActionState(runContactImport.bind(null,clientId),initial);
  const [csv,setCsv]=useState("");
  const reviewed=state.kind==="preview"&&state.csv===csv;
  const summary=state.kind==="preview"||state.kind==="applied"?state.summary:null;
  return <>
    <section className={card}><h2 className="text-xl font-bold">1. Paste contact CSV</h2>
      <p className="mt-1 text-sm">Use synthetic data only in this isolated rehearsal. First row: <code>name,email,phone</code>. Use international phone format, such as +12025550123. Either email or phone is required. No consent is inferred.</p>
      <form action={dispatch} className="mt-4 space-y-3">
        <input type="hidden" name="mode" value="preview"/>
        <label className="block font-semibold" htmlFor="contact-csv">Contact CSV</label>
        <textarea id="contact-csv" name="csv" rows={8} className="min-w-0 w-full rounded-xl border border-[#a9bbd3] p-3 text-sm font-mono" value={csv}
          placeholder={"name,email,phone\nExample Contact,example@example.test,+12025550123"} maxLength={64000} onChange={e=>setCsv(e.target.value)} required/>
        <button className={button} disabled={pending||!csv.trim()}>Preview contact import</button>
      </form></section>
    {state.kind==="error"&&<p role="alert" className="rounded-xl bg-orange-50 p-4 font-semibold">{state.message}</p>}
    {summary&&<section className={card} aria-label="Contact import preview">
      <h2 className="text-xl font-bold">{state.kind==="applied"?"Import receipt":"2. Review contact import"}</h2>
      {state.kind==="preview"&&!reviewed&&<p role="alert" className="mt-2 text-sm font-semibold text-orange-800">CSV changed. Preview the revised CSV again.</p>}
      {state.kind==="applied"&&<p role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 font-semibold">{state.duplicate?"Existing import receipt: ":"Import complete: "}{state.created} contact{state.created===1?"":"s"} added. No lead or consent created.</p>}
      <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">{[["Ready",summary.ready],["Duplicate",summary.duplicates],["Review conflict",summary.conflicts],["Invalid",summary.invalid]].map(([label,value])=><div key={label} className="rounded-xl border border-blue-100 bg-blue-50 p-3"><dt className="text-sm">{label}</dt><dd className="mt-1 text-xl font-bold">{value}</dd></div>)}</dl>
      <ol className="mt-4 divide-y rounded-xl border">{summary.rows.map(row=><li key={row.index} data-import-row={row.index} className="grid gap-1 p-3 sm:grid-cols-[6rem_9rem_1fr]">
        <strong>Row {row.index}</strong><span className="font-semibold">{labels[row.status]}</span><span className="text-sm text-slate-700">{reasons[row.reason]??"Review needed"}</span>
      </li>)}</ol>
      {reviewed&&summary.ready>0&&<form action={dispatch} className="mt-4 space-y-3">
        <input type="hidden" name="mode" value="apply"/><input type="hidden" name="csv" value={csv}/><input type="hidden" name="request" value={summary.request_id}/>
        <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" name="confirm" value="yes" required className="mt-1 size-5"/>I approve importing ready rows only; all duplicate, conflict and invalid rows stay unchanged.</label>
        <button className={button} disabled={pending}>Import {summary.ready} ready contact{summary.ready===1?"":"s"}</button>
      </form>}
      {reviewed&&summary.ready===0&&<p className="mt-3 font-semibold text-slate-700">No ready rows. Resolve conflicts or invalid rows outside this import before previewing again.</p>}
      <p className="mt-3 text-xs text-slate-600">The server rechecks the approved preview immediately before saving. No contact is overwritten or merged; no email, text, lead, alert or opt-in is created.</p>
    </section>}
  </>;
}
