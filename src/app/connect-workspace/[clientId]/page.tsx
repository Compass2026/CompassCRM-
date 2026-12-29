import type {Metadata} from "next";
import Link from "next/link";
import {candidateRpc,parseBaseline,requireRehearsalAdmin} from "@/lib/connect-rehearsal";
import {businessDay} from "@/lib/connect-business-time";
import {createManualLead,prepareWorkspace} from "./actions";

export const metadata:Metadata={title:"Compass Connect | Persistent workspace rehearsal",robots:{index:false,follow:false}};
const field="mt-1 block w-full rounded-xl border border-[#a9bbd3] bg-white px-3 py-3 text-[#112847] focus:outline-2 focus:outline-[#E65C16]";
const card="rounded-2xl border border-[#c2d4ea] bg-white p-5 shadow-sm";
const button="min-h-12 rounded-xl bg-[#E65C16] px-5 py-3 font-bold text-[#112847] hover:bg-[#ffac78]";
const errors:Record<string,string>={timezone:"Choose a valid business time zone.",prepare:"Workspace could not be prepared.",request:"This request changed. Review the saved lead before trying again.",validation:"Enter a valid email or international phone number and review the contact details.",unavailable:"The workspace is unavailable or not enabled.",receipt:"No save receipt was confirmed. Check the existing lead list first."};

export default async function RehearsalPage({params,searchParams}:{params:Promise<{clientId:string}>;searchParams:Promise<{saved?:string;issue?:string}>}){
  const {clientId}=await params;
  const {supabase,client}=await requireRehearsalAdmin(clientId);
  const {saved,issue}=await searchParams;
  const result=await candidateRpc(supabase,"connect_baseline_read",{p_client:clientId});
  const baseline=parseBaseline(result.data);
  const source=baseline?await supabase.from("inquiry_sources").select("id").eq("client_id",clientId).eq("kind","manual").maybeSingle():null;
  const leads=source?.data?await supabase.from("inquiries").select("id,name,service_type,status,received_at").eq("client_id",clientId)
    .eq("source_id",source.data.id).order("received_at",{ascending:false}).limit(100):null;
  const rows=leads?.data??[];
  const savedLead=rows.find(row=>row.id===saved);
  // Request-time server-generated idempotency key, bound to this form.
  const requestId=crypto.randomUUID();
  return <main className="min-h-screen bg-[#DCEEFF] p-4 text-[#112847] sm:p-8"><div className="mx-auto max-w-5xl space-y-5">
    <header className="rounded-2xl bg-[#112847] p-6 text-white">
      <p className="text-sm font-bold uppercase tracking-wider text-[#ffb98b]">Compass Connect · Isolated database rehearsal</p>
      <h1 className="mt-2 text-3xl font-bold text-white">{client.name}</h1>
      <p className="mt-1 text-blue-100">Persistent lead workspace · fictional test data only</p>
      <div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-white/10 px-3 py-2 text-sm">Outbound off</span><span className="rounded-full bg-white/10 px-3 py-2 text-sm">AI off</span><span className="rounded-full bg-white/10 px-3 py-2 text-sm">Billing off</span></div>
    </header>
    {issue&&<div role="alert" className="rounded-xl bg-[#FFE7D2] p-4 font-semibold">{errors[issue]??"The operation did not finish."}</div>}
    {result.error?<section role="alert" className={card}>The isolated schema is unavailable. No operation was attempted.</section>:
    !baseline?<section className={card}><h2 className="text-xl font-bold">Prepare workspace</h2><p className="mt-1 text-sm">This creates only disabled-by-default settings. It does not grant access or connect providers.</p>
      <form action={prepareWorkspace.bind(null,clientId)} className="mt-4 grid gap-4">
        <label className="font-semibold">Business time zone<select name="timeZone" className={field} defaultValue="America/Chicago"><option value="America/Chicago">Central · America/Chicago</option><option value="America/Los_Angeles">Pacific · America/Los_Angeles</option><option value="America/New_York">Eastern · America/New_York</option><option value="America/Denver">Mountain · America/Denver</option><option value="UTC">UTC</option></select></label>
        <button className={button}>Prepare workspace</button>
      </form></section>:
      <><div className="grid gap-4 sm:grid-cols-2"><section className={card}><p className="font-semibold text-sm">Business time zone</p><p className="mt-2 text-xl font-bold">{baseline.timeZone}</p></section><section className={card}><p className="font-semibold text-sm">Manual leads loaded</p><p className="mt-2 text-3xl font-bold">{rows.length}</p><p className="text-xs">Latest 100 records, not a total account count.</p></section></div>
      <section className={card}><h2 className="text-xl font-bold">Guided onboarding</h2><p className="mt-1 text-sm">Preview canonical contact identities and approve only new, conflict-free rows. No lead or consent is created.</p>{baseline.contactImportEnabled?<Link className="mt-3 inline-flex min-h-12 items-center rounded-xl border px-4 py-2 font-bold text-[#112847]" href={"/connect-contact-import/"+clientId}>Import contacts</Link>:<p className="mt-2 text-sm font-semibold">Contact import awaits separate activation.</p>}</section>
      {savedLead&&<div role="status" className="rounded-xl border border-green-300 bg-green-50 p-4 font-semibold">Lead saved: {savedLead.name}</div>}
      {baseline.operationsEnabled?<section className={card}><h2 className="text-xl font-bold">Add a lead</h2><p className="mt-1 text-sm">A manual entry creates a lead and contact but never sends an alert, text or email.</p>
        <form action={createManualLead.bind(null,clientId,requestId)} className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="font-semibold">Contact name<input name="name" className={field} required maxLength={200}/></label>
          <label className="font-semibold">Email<input name="email" type="email" className={field} maxLength={254}/></label>
          <label className="font-semibold">Phone (international format)<input name="phone" type="tel" className={field} maxLength={16} placeholder="+12025550123"/></label>
          <label className="font-semibold">Service<input name="service" className={field} maxLength={200}/></label>
          <label className="font-semibold sm:col-span-2">Inquiry message<textarea name="message" rows={3} className={field} required maxLength={10000}/></label>
          <button className={button+" sm:col-span-2"}>Save manual lead</button>
        </form></section>:<section className={card}><h2 className="text-xl font-bold">Internal operations not enabled</h2><p className="mt-1 text-sm">Prepared settings do not grant write access. An independently approved workspace activation is required.</p></section>}
      <section className={card} aria-label="Saved manual leads"><h2 className="text-xl font-bold">Saved manual leads</h2>
        {leads?.error||source?.error?<p role="alert">Manual leads could not be loaded.</p>:rows.length===0?<p className="mt-3">No manual leads recorded.</p>:<ul className="mt-3 divide-y divide-[#DCEEFF]">{rows.map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="min-w-0"><p className="break-words font-bold">{row.name}</p><p className="text-sm">{row.service_type||"No service recorded"} · {businessDay(Date.parse(row.received_at),baseline.timeZone)}</p></div>
          <div className="flex items-center gap-2"><span className="rounded-full bg-[#DCEEFF] px-3 py-1 text-sm capitalize">{row.status}</span><Link className="rounded-xl border px-3 py-2 font-semibold" href={`/clients/${clientId}/inquiries/${row.id}`}>Open lead</Link></div>
        </li>)}</ul>}
      </section></>}
  </div></main>;
}
