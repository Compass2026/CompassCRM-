import type { Metadata } from "next";
import Link from "next/link";
import {requireHostedPilot} from "@/lib/connect-hosted";
import {recordWrittenConsent,approveServiceReply,sendApprovedReply} from "./actions";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Compass Connect | Business phone",robots:{index:false,follow:false}};
type Incoming={sid:string;phone:string;body:string;receivedAt:string;keyword:string|null};
type Outgoing={intentId:string;phone:string;body:string;attempt:string;delivery:string};
type Voice={sid:string;parentSid:string;leg:"parent"|"forward";caller:string|null;status:string;duration:number|null;receivedAt:string;sequence:number};
type Consent={phone:string;written:boolean;blocked:boolean};
type Workspace={configured:boolean;bindingId?:string;number?:string;inboundEnabled?:boolean;voiceEnabled?:boolean;sendEnabled?:boolean;inbound?:Incoming[];outbound?:Outgoing[];voice?:Voice[];consent?:Consent[]};
type Rpc={rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
const status:Record<string,string>={held:"Operation held. Check sender, consent, and access.",consent_recorded:"Written service consent recorded. No message sent.",approved_not_sent:"Exact reply approved. No message sent.",accepted:"Provider accepted the reply. Check delivery status separately.",blocked:"No message sent: sender or consent gate held.",already_claimed:"This reply has already been claimed. Review receipts; do not retry.",rejected:"Provider rejected the reply. Review the receipt.",uncertain:"Outcome unconfirmed. Review receipts; do not retry.",not_sent:"No provider request made; the claim is closed."};
const field="mt-1 w-full rounded-xl border border-[#a9bbd3] bg-white px-3 py-2";
const display=(date:string)=>new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/Chicago"}).format(new Date(date));
export default async function PhoneWorkspace({searchParams}:{searchParams:Promise<{result?:string}>}){
 const {db,id}=await requireHostedPilot();
 const r=await (db as unknown as Rpc).rpc("connect_compass_number_workspace",{p_client:id});
 const {result}=await searchParams;
 const value=r.data as Workspace|null;
 const ready=!r.error&&value?.configured===true&&typeof value.bindingId==="string";
 const inbound=ready&&Array.isArray(value.inbound)?value.inbound:[];
 const outbound=ready&&Array.isArray(value.outbound)?value.outbound:[];
 const voice=ready&&Array.isArray(value.voice)?value.voice:[];
 const contacts=Array.from(new Set(inbound.map(x=>x.phone)));
 return <div data-wide-page className="space-y-5">
  <header className="game-hero"><p className="game-eyebrow">Compass Connect · Owner-only</p><h1>Business phone &amp; messages</h1>
   <p className="game-hero-copy">Receipts and service replies. Phone logs are not automatically qualified prospects, recorded calls, or consent.</p>
   <Link href="/connect-internal" className="game-action game-action-ghost mt-4">Back to internal leads</Link></header>
  {result&&<p role="status" className="game-section">{status[result]??"Review the actual receipt."}</p>}
  {r.error?<section role="alert" className="game-section">Phone workspace could not be verified. No controls available.</section>:!ready?<section className="game-section">Dedicated number binding not configured.</section>:<>
  <section className="game-section"><h2 className="game-section-title">{value.number} · Connection status</h2>
   <p>SMS receive {value.inboundEnabled?"enabled":"held"} · Voice receipts {value.voiceEnabled?"enabled":"held"} · Manual service replies {value.sendEnabled?"enabled":"held"}. Enabled settings are not proof of a receipt.</p>
   <p className="text-sm">No recording, automatic reply, marketing campaign, or outbound calling is enabled here.</p></section>
  <section className="game-section"><h2 className="game-section-title">Incoming messages</h2>{inbound.length===0?<p>No recorded SMS receipts.</p>:<ul className="divide-y divide-[#DCEEFF]">{inbound.map(x=><li key={x.sid} className="py-3"><strong>{x.phone} · {display(x.receivedAt)}</strong><p className="whitespace-pre-wrap break-words">{x.body}</p>{x.keyword&&<p>Transport keyword: {x.keyword}</p>}</li>)}</ul>}<p className="text-sm">Latest 100, not total.</p></section>
  <section className="game-section"><h2 className="game-section-title">Incoming voice receipts</h2>
   {voice.length===0?<p>No recorded call receipts.</p>:<ul className="divide-y divide-[#DCEEFF]">{voice.map(x=><li key={x.sid+"|"+x.leg+"|"+x.status+"|"+x.sequence} className="py-3"><strong>{x.leg==="parent"?x.caller??"Caller not verified":"Forwarded leg"} · {x.status}</strong><p>{display(x.receivedAt)}{x.duration!==null?" · "+x.duration+"s":""}</p><small>Call {x.parentSid.slice(-8)} · provider event (not an answered/missed classification)</small></li>)}</ul>}<p className="text-sm">Latest 100 events, not unique calls. A parent completion does not prove the forwarded call was answered.</p></section>
  <section className="game-section"><h2 className="game-section-title">Written consent &amp; reply approval</h2>
   <p>Incoming SMS, START, or an answered call alone never grants service consent. Only exact documented written permission for the named service use case is eligible.</p>
   {contacts.map(number=>{const c=value.consent?.find(x=>x.phone===number);return <div className="mt-4 border rounded-xl p-4" key={number}>
    <h3 className="font-bold">{number} · {c?.blocked?"STOP / blocked":c?.written?"written evidence recorded":"written permission not recorded"}</h3>
    {!c?.blocked&&<form action={recordWrittenConsent.bind(null,value.bindingId!,number,crypto.randomUUID())} className="space-y-2 mt-3">
     <label className="block">Written permission timestamp (ISO 8601 including time zone)<input className={field} required name="writtenAt" placeholder="2026-12-30T12:00:00-06:00"/></label>
     <label className="block">Secure evidence reference (not a credential)<input className={field} required name="ref" maxLength={500}/></label>
     <label className="block"><input type="checkbox" value="yes" name="confirm" required/> I verified this person&apos;s written permission for these Compass service communications.</label>
     <button className="game-action">Record written consent</button></form>}
    {c?.written&&!c.blocked&&<form action={approveServiceReply.bind(null,value.bindingId!,number,crypto.randomUUID())} className="space-y-2 mt-3">
     <label className="block">Exact service reply (no promotions)<textarea className={field} name="body" required maxLength={1600} rows={3}/></label>
     <label className="block"><input type="checkbox" value="yes" name="confirm" required/> I approve this exact service reply to this recipient. This only stores approval.</label>
     <button className="game-action">Approve exact reply</button></form>}
    </div>})}
  </section>
  <section className="game-section"><h2 className="game-section-title">Approved replies &amp; delivery</h2>
   {outbound.length===0?<p>No approved replies.</p>:<ul className="divide-y divide-[#DCEEFF]">{outbound.map(x=><li className="py-4" key={x.intentId}><strong>{x.phone} · {x.attempt} · delivery {x.delivery}</strong><p className="whitespace-pre-wrap break-words">{x.body}</p>
    {value.sendEnabled&&x.attempt==="approved"&&<form action={sendApprovedReply.bind(null,x.intentId)} className="mt-2 flex flex-wrap items-center gap-3"><label><input type="checkbox" name="confirm" value="yes" required/> Send this exact approved service reply now.</label><button className="game-action game-action-primary">Send once</button></form>}
   </li>)}</ul>}</section>
  </>}
 </div>;
}
