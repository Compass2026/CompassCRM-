import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata:Metadata={title:"Compass Connect | Meta lead intake",robots:{index:false,follow:false}};
type Row={id:string;name:string;email:string|null;phone:string|null;status:string;submitted_at:string;received_at:string};
type Preview={clientName:string;sourceLabel:string;bindingEnabled:boolean;sourceEnabled:boolean;reconcileEnabled:boolean;approvedFrom:string;receiptCount:number;newRawCount:number;rows:Row[]};
type Rpc={rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:unknown;error:unknown}>};
const time=(s:string)=>new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/Chicago"}).format(new Date(s));

export default async function ZernioPilotPage(){
 // Never use an elevated service client for an owner-facing route. No tenant/input selector.
 const db=await createClient();
 const {data:auth,error:authError}=await db.auth.getUser();
 if(authError||!auth.user)notFound();
 const r=await (db as unknown as Rpc).rpc("meta_intake_owner_preview",{});
 if(r.error||!r.data||typeof r.data!=="object")notFound();
 const v=r.data as Preview;
 if(!Array.isArray(v.rows)||!Number.isSafeInteger(v.receiptCount)||!Number.isSafeInteger(v.newRawCount)||typeof v.clientName!=="string")notFound();
 const lastReceipt=v.rows[0]?.received_at??null;
 const armed=v.bindingEnabled&&v.sourceEnabled&&v.reconcileEnabled;
 return <div data-wide-page className="space-y-5">
  <header className="game-hero"><p className="game-eyebrow">Compass Connect · Owner-only pilot</p>
   <h1>{v.clientName} | Meta lead intake</h1><p className="game-hero-copy">Receive-only instant form receipts. These are unqualified submissions, not verified sales or messaging permission.</p>
   <Link href="/connect-agency" className="game-action game-action-ghost mt-4">Back to agency sales</Link>
  </header>
  <section className="game-section"><h2 className="game-section-title">Intake status</h2>
   <p>{v.bindingEnabled&&v.sourceEnabled?"Capture gates enabled":"Capture held"} · Reconciliation {v.reconcileEnabled?"enabled":"held"}. Enabled configuration is not proof of provider delivery.</p><p>Approved window starts {time(v.approvedFrom)} CT. No client portal, invitations, outgoing messages or automated replies are available here.</p>
  </section>
  <section className="game-section"><h2 className="game-section-title">Canonical receipts</h2>
   <div className="grid gap-3 sm:grid-cols-2"><div><strong>{v.receiptCount}</strong><p>Recorded form submissions</p></div><div><strong>{v.newRawCount}</strong><p>New raw submissions</p></div></div>
   <p>Counts are Compass receipts, not Meta&apos;s account-wide or form-reported submission counts or qualified leads.</p>
   {lastReceipt?<p>Last actual canonical receipt: {time(lastReceipt)} CT.</p>:<p>{armed&&v.receiptCount===0?"Armed, awaiting first canonical receipt. Live Meta access is not yet proven.":"No canonical receipt timestamp is available."}</p>}
   <p>Provider recovery-check time and HTTP success alone are not proof of a successful live Meta read.</p>
   {v.rows.length===0?<p>No canonical Meta receipts in this approved pilot.</p>:<ul className="divide-y divide-[#DCEEFF]">{v.rows.map(x=><li key={x.id} className="py-4"><strong className="break-words">{x.name}</strong><p className="break-all">{x.email??"Email unavailable"} · {x.phone??"Phone unavailable"}</p><p>{x.status} · submitted {time(x.submitted_at)} · received {time(x.received_at)}</p><small>{v.sourceLabel}</small></li>)}</ul>}
   <p className="text-sm">Latest 25 rows only. Historical gaps, zero-retention answers, tests and provider counts are not invented.</p>
  </section>
 </div>;
}
