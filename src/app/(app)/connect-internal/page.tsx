import type { Metadata } from "next";
import Link from "next/link";
import { requireHostedPilot, hostedBaseline } from "@/lib/connect-hosted";
import { prepareInternalWorkspace, saveInternalLead } from "./actions";
import { businessDay } from "@/lib/connect-business-time";

export const dynamic="force-dynamic";
export const metadata:Metadata = {title:"Compass Connect | Internal lead workspace",robots:{index:false,follow:false}};
const errors:Record<string,string>={
  prepare:"Workspace setup did not finish. No activation occurred.",
  unavailable:"Manual intake is unavailable or disabled.",
  validation:"Enter a name, message and valid email or international phone.",
  retry:"Review existing lead records before retrying.",
  receipt:"No confirmed receipt. Check existing leads before trying again.",
};
const field="mt-1 block w-full rounded-xl border border-[#a9bbd3] bg-white px-3 py-3 text-[#112847]";
const button="game-action game-action-primary";
export default async function ConnectInternalPage({searchParams}:{searchParams:Promise<{saved?:string;issue?:string}>}){
  const {db,id}=await requireHostedPilot();
  const state=await hostedBaseline(db,id);
  const {saved,issue}=await searchParams;
  const result=state.baseline?await db.from("inquiries")
    .select("id,name,service_type,status,received_at").eq("client_id",id)
    .order("received_at",{ascending:false}).limit(100):null;
  const rows=result?.data??[];
  const receipt=rows.find(row=>row.id===saved);
  const requestId=crypto.randomUUID();
  return <div data-wide-page className="space-y-5">
    <header className="game-hero" data-game-view="connect">
      <p className="game-eyebrow">Compass Connect · Owner-only pilot</p>
      <h1 className="mt-2">Compass Marketing | Leads</h1>
      <p className="game-hero-copy mt-2">Canonical inbound inquiries, separate from prospecting. Website and business-number connections have separate verified activation gates. Email automation, AI actions, billing and staff enrollment remain off.</p>
      <div className="flex flex-wrap gap-3"><Link href="/connect-agency" className="game-action game-action-ghost mt-4">Back to agency sales</Link><Link href="/connect-internal/communications" className="game-action game-action-ghost mt-4">Business phone &amp; messages</Link><Link href="/connect-internal/automation" className="game-action game-action-ghost mt-4">Lead actions</Link></div>
    </header>
    {issue&&<p role="alert" className="game-section">{errors[issue]??"The operation did not finish."}</p>}
    {state.unavailable?<section className="game-section" role="alert">Workspace could not be verified. No write controls are available.</section>:
      !state.baseline?<section className="game-section"><h2 className="game-section-title">Prepare internal workspace</h2><p>Creates inactive settings only. Central time; no client enrollment or provider activation.</p><form action={prepareInternalWorkspace}><button className={button+" mt-4"}>Prepare workspace</button></form></section>:
      <>
      <section className="game-section"><h2 className="game-section-title">Latest inquiries</h2>
        {result?.error?<p role="alert">Could not load inquiries. No empty count assumed.</p>:rows.length===0?<p>No inquiries recorded.</p>:<ul className="mt-3 divide-y divide-[#DCEEFF]">{rows.map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div><strong>{row.name}</strong><p>{row.service_type||"No service recorded"} · {businessDay(Date.parse(row.received_at),state.baseline!.timeZone)}</p></div><span>{row.status}</span><Link href={`/connect-internal/${row.id}`} className="game-action">Open lead</Link></li>)}</ul>}
        <p className="text-sm">Latest 100, not total account count.</p>
      </section>
      {receipt&&<div role="status" className="game-section">Lead saved: {receipt.name}</div>}
      {state.baseline.operationsEnabled?<section className="game-section"><h2 className="game-section-title">Add manual inquiry</h2><p>No text, email, alert or consent is created by manual entry.</p>
        <form action={saveInternalLead.bind(null,requestId)} className="mt-4 grid gap-4 sm:grid-cols-2">
          <label>Contact name<input name="name" required maxLength={200} className={field}/></label>
          <label>Email<input name="email" type="email" maxLength={254} className={field}/></label>
          <label>Phone (international format)<input name="phone" type="tel" placeholder="+12025550123" maxLength={16} className={field}/></label>
          <label>Service<input name="service" maxLength={200} className={field}/></label>
          <label className="sm:col-span-2">Inquiry message<textarea name="message" required maxLength={10000} rows={3} className={field}/></label>
          <button className={button+" sm:col-span-2"}>Save manual lead</button>
        </form>
      </section>:<section className="game-section"><h2 className="game-section-title">Manual intake is off</h2><p>Separate activation is required. Existing inquiries remain visible to the authorized owner.</p></section>}
      </>}
  </div>;
}
