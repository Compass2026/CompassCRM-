/* PRIVATE candidate. Only owner verified on every RPC. No external channel. */
import type { Metadata } from "next";
import Link from "next/link";
import {requireHostedPilot,hostedBaseline} from "@/lib/connect-hosted";
import {classifyAutomationReview,completeAutomationEffect} from "./actions";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Compass Connect | Internal lead actions",robots:{index:false,follow:false}};
type Effect={kind:"assignment"|"in_app_notification"|"follow_up";state:"pending"|"complete"|"suppressed";due_at:string|null};
type Review={inquiry_id:string;receipt_at:string;category:string;hold_reason:string|null;effects:Effect[]};
type Rpc={rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const kinds=["assignment","in_app_notification","follow_up"];
const categories=["unclassified","customer_inquiry","vendor","test","spam"];
function valid(v:unknown):v is Review {
 if(!object(v)||typeof v.inquiry_id!=="string"||!uuid.test(v.inquiry_id)||typeof v.receipt_at!=="string"||!Number.isFinite(Date.parse(v.receipt_at))||typeof v.category!=="string"||!categories.includes(v.category)||!(v.hold_reason===null||typeof v.hold_reason==="string")||!Array.isArray(v.effects))return false;
 return v.effects.every(e=>object(e)&&typeof e.kind==="string"&&kinds.includes(e.kind)&&typeof e.state==="string"&&["pending","complete","suppressed"].includes(e.state)&&(e.due_at===null||typeof e.due_at==="string"&&Number.isFinite(Date.parse(e.due_at))));
}
const fmt=(s:string)=>new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/Chicago"}).format(new Date(s));
const labels:Record<string,string>={assignment:"Assigned to you",in_app_notification:"Internal notification",follow_up:"Follow-up",unclassified:"Review required",customer_inquiry:"Customer inquiry",vendor:"Vendor / non-sales",test:"Test",spam:"Spam",closed:"Closed",disabled:"Automation disabled",owner_changed:"Owner changed",opt_out:"Communication opt-out"};
export default async function AutomationPage({searchParams}:{searchParams:Promise<{result?:string}>}){
 const {db,id}=await requireHostedPilot();
 const state=await hostedBaseline(db,id);
 const {result}=await searchParams;
 const response=state.baseline?.operationsEnabled?await (db as unknown as Rpc).rpc("connect_internal_automation_queue",{p_client:id}):null;
 const payload=response?.data;
 const ok=response&&!response.error&&object(payload)&&typeof payload.enabled==="boolean"&&Array.isArray(payload.rows)&&payload.rows.every(valid);
 const enabled=ok&&object(payload)&&payload.enabled===true;
 const rows=enabled&&object(payload)&&Array.isArray(payload.rows)?payload.rows.filter(valid):[];
 return <div className="space-y-5" data-wide-page>
  <header className="game-hero"><p className="game-eyebrow">Compass Connect · Owner-only</p><h1>Lead actions</h1><p className="game-hero-copy">Verified website inquiries only. Review actual intent, then create internal assignment and follow-up. No automated calls, texts or emails.</p><Link href="/connect-internal" className="game-action game-action-ghost mt-4">Back to leads</Link></header>
  {result&&<p role="status" className="game-section">{result==="saved"?"Internal action recorded.":result==="held"?"Action not recorded. Review current state before retry.":"Refresh current state."}</p>}
  {!ok?<section className="game-section" role="alert">Automation unavailable or not deployed. Existing leads and intake remain separate.</section>:!enabled?<section className="game-section">Automation is off. No action created; separate activation required.</section>:
  <section className="game-section"><h2 className="game-section-title">Latest verified website receipts</h2><p>Latest 100 review records, not total business volume. Contact information stays on the existing lead record.</p>
  {rows.length===0?<p>No post-activation review records available.</p>:<ul className="space-y-4 mt-4">{rows.map(row=><li key={row.inquiry_id} className="rounded-xl border border-[#DCEEFF] p-4">
   <div className="flex flex-wrap justify-between gap-3"><div><strong>{labels[row.category]}</strong><p>{fmt(row.receipt_at)} Central</p></div><Link href={"/connect-internal/"+row.inquiry_id} className="game-action">Open lead</Link></div>
   {row.hold_reason?<p role="status" className="mt-3 font-semibold">Held: {labels[row.hold_reason]??"Requires review"}. No action.</p>:row.category==="unclassified"?<form action={classifyAutomationReview.bind(null,row.inquiry_id)} className="flex flex-wrap gap-3 mt-3"><label>Classify from verified lead context<select name="category" required defaultValue="" className="block rounded-xl border px-3 py-2"><option value="" disabled>Select category</option><option value="customer_inquiry">Actual customer inquiry</option><option value="vendor">Vendor / non-sales</option><option value="test">Test</option><option value="spam">Spam</option></select></label><button className="game-action game-action-primary">Record classification</button></form>:null}
   {row.effects.length>0&&<ul className="mt-3 space-y-2">{row.effects.map(e=><li key={e.kind} className="flex flex-wrap gap-3 justify-between"><span>{labels[e.kind]} · {e.state}{e.due_at?" · "+fmt(e.due_at)+" Central":""}</span>{!row.hold_reason&&e.state==="pending"&&e.kind!=="assignment"&&<form action={completeAutomationEffect.bind(null,row.inquiry_id,e.kind)}><button className="game-action">{e.kind==="in_app_notification"?"Acknowledge":"Mark follow-up complete"}</button></form>}</li>)}</ul>}
  </li>)}</ul>}</section>}
 </div>
}
