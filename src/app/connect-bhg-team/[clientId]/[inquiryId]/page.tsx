import type {Metadata} from "next";
import Link from "next/link";
import {requireBHGStaffDetail,bhgStaffRehearsal,bhgWebsiteAutomationStatus} from "@/lib/connect-bhg-staff";
import {businessDay,businessZoneLabel,formatConnectWhen} from "@/lib/connect-business-time";
import {addStaffNote,classifyWebsiteAutomation,saveStaffFollowup,saveStaffSale} from "./actions";
export const metadata:Metadata={title:"Compass Connect | BHG lead detail",robots:{index:false,follow:false}};
const card="rounded-2xl border border-[#bcd1e8] bg-white p-5 shadow-sm";
const input="mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2";
const btn="min-h-11 rounded-xl bg-[#E65C16] px-4 py-2 font-bold text-[#112847] hover:bg-[#ffac78]";
const issues:Record<string,string>={changed:"This lead or assignment changed. Review the latest saved record and try again.",invalid:"Check the form and try again.",unavailable:"This action is unavailable.",duplicate:"A possible repeat-contact sale needs review by a manager. No sale was recorded.",manager_review:"Only a manager may correct a previously closed sale. No sale was changed."};
const savedLabels:Record<string,string>={note:"Note saved",followup:"Follow-up saved",sale:"Sales saved",automation:"Classification saved. No message sent."};
const ackLabels:Record<string,string>={inert_intent_only:"Care acknowledgment staged for review",system_ack_not_human_response:"Automatic receipt does not replace personal follow-up",not_buyer:"No acknowledgment for non-buyer",no_exact_form_care_consent:"No matching form-specific care consent",sender_not_ready:"Sender registration or binding not verified",template_or_sender_not_approved:"Template or sender not approved",opted_out:"Recipient opted out",inbound_reply_received:"Recipient already replied",outbound_attempt_failed:"Prior attempt failed; manual review required",outbound_already_attempted:"Prior outbound attempt exists",repeat_contact_review:"Repeat contact requires review",assignment_changed:"Assignment changed",assignee_inactive:"Assigned staff member is inactive or no longer authorized",source_or_activation_changed:"Source or activation changed",lead_not_new:"Lead no longer new",disabled:"Automation disabled",no_contact_phone:"No matched contact and phone",test_or_linked:"Test or linked lead"};
function amount(value:number|null|undefined){return value==null?"":(value/100).toFixed(2);}
export default async function StaffLeadDetail({params,searchParams}:{params:Promise<{clientId:string;inquiryId:string}>;searchParams:Promise<{saved?:string;issue?:string}>}){
 const {clientId,inquiryId}=await params;
 const {detail:d,supabase}=await requireBHGStaffDetail(clientId,inquiryId);
 const automation=d.role==="manager"?await bhgWebsiteAutomationStatus(supabase,clientId,inquiryId):null;
 const {saved,issue}=await searchParams;
 const active=d.followup!==null&&d.followup.action!=="completed";
 // The database returns its business-local date, matching sale validation.
 const today=d.business_today;
 const earliest=businessDay(Date.parse(d.received_at),d.time_zone);
 const label=businessZoneLabel(d.time_zone);
 const initial=d.sale?.stage??(d.status==="closed"?"":d.status);
 const mayEditSale=d.role!=="rep"||(d.status!=="closed"&&!d.sale?.requires_manager_correction);
 return <main className="min-h-screen bg-[#DCEEFF] p-4 text-[#112847] sm:p-8"><div className="mx-auto max-w-4xl space-y-5">
  <Link href={"/connect-bhg-team/"+clientId} className="inline-flex min-h-11 items-center font-semibold underline">Back to lead queue</Link>
  <header className="rounded-3xl bg-[#112847] p-5 text-white">
   <p className="text-sm font-bold uppercase tracking-wider text-[#ffbc8e]">Compass Connect · BHG sales team</p>
   <h1 className="mt-2 break-words text-3xl font-bold text-white">{d.name}</h1>
   <p className="mt-2 text-blue-100 capitalize">{d.status} · {d.role} · assignment {d.assignment_revision}</p>
  </header>
  <p className="rounded-xl border border-orange-300 bg-[#FFE7D2] p-4 text-sm">{bhgStaffRehearsal()?"Fictional workspace · isolated rehearsal saves.":"BHG sales workspace · canonical records."} No provider messages, payments or notifications.</p>
  {saved&&savedLabels[saved]&&<p role="status" className="rounded-xl bg-green-100 p-4 font-semibold">{savedLabels[saved]}</p>}
  {issue&&<p role="alert" className="rounded-xl bg-orange-100 p-4 font-semibold">{issue==="automation_held"?"Automation held; review source, receipt, lead status or permissions. No message sent.":issues[issue]??"Unable to save."}</p>}
  <section className={card} aria-label="Lead details">
   <h2 className="text-xl font-bold">Lead details</h2>
   <dl className="mt-3 grid gap-3 sm:grid-cols-2">
    <div className="min-w-0"><dt className="font-semibold">Email</dt><dd className="break-all">{d.email??"Not recorded"}</dd></div>
    <div><dt className="font-semibold">Phone</dt><dd>{d.phone??"Not recorded"}</dd></div>
    <div><dt className="font-semibold">Service</dt><dd className="break-words">{d.service_type??"Not recorded"}</dd></div>
    <div><dt className="font-semibold">Received ({label})</dt><dd>{formatConnectWhen(d.received_at,d.time_zone)}</dd></div>
   </dl>
   <h3 className="mt-4 font-semibold">Inquiry</h3><p className="mt-1 whitespace-pre-wrap break-words">{d.message}</p>
  </section>
  {automation&&(!("state" in automation)||automation.state!=="disabled")&&<section className={card} aria-label="Website lead actions">
   <h2 className="text-xl font-bold">Website lead actions</h2>
   <p className="mt-2 text-sm">Review the buyer identity before assigning a response target. Customer acknowledgment is sent only under separately enabled, verified customer-care settings. It does not replace a human response.</p>
   {"state" in automation?automation.state==="not_classified"?<form className="mt-3 space-y-3" action={classifyWebsiteAutomation.bind(null,clientId,inquiryId,d.assignment_revision,automation.receipt_id,crypto.randomUUID())}>
    <label className="block font-semibold">Classify inquiry<select name="category" className={input} required defaultValue=""><option value="" disabled>Choose one</option><option value="customer_inquiry">Genuine customer inquiry</option><option value="vendor">Vendor / solicitation</option><option value="test">Internal test</option><option value="spam">Spam</option></select></label>
    <button className={btn} type="submit">Save classification</button>
   </form>:<p className="mt-3 text-sm">No eligible new website receipt. Existing actions remain unchanged.</p>:
    <div className="mt-3 space-y-1 text-sm"><p>Classification: {automation.category.replaceAll("_"," ")}</p>
     <p>Response target: {automation.due_at?formatConnectWhen(automation.due_at,d.time_zone):"Not applicable"} ({automation.followup_state.replaceAll("_"," ")})</p>
     <p>Acknowledgment: {ackLabels[automation.ack_reason]??"Held for review"} — {automation.acknowledgment.replaceAll("_"," ")}.</p>
    </div>}
  </section>}
  <section className={card} aria-label="Lead notes"><h2 className="text-xl font-bold">Notes</h2>
   {d.notes.length===0?<p className="mt-2">No notes recorded.</p>:<ul className="mt-3 divide-y divide-[#DCEEFF]">{d.notes.map(n=><li key={n.id} className="py-3"><p className="text-sm font-semibold">{n.author_name} · {formatConnectWhen(n.created_at,d.time_zone)}</p><p className="mt-1 whitespace-pre-wrap break-words">{n.body}</p></li>)}</ul>}
   <p className="mt-2 text-xs">Latest {Math.min(100,d.notes.length)} notes. Notes are immutable and do not send messages.</p>
   <form className="mt-4 space-y-3" action={addStaffNote.bind(null,clientId,inquiryId,d.assignment_revision,crypto.randomUUID())}>
    <label className="block font-semibold">New note<textarea name="note" className={input} rows={3} maxLength={5000} required/></label>
    <button type="submit" className={btn}>Save note</button>
   </form>
  </section>
  <section className={card} aria-label="Lead follow-up"><h2 className="text-xl font-bold">Dated follow-up</h2>
   {d.followup&&<p className="mt-2 text-sm">Latest: {d.followup.action} · {d.followup.task} · {d.followup.due}</p>}
   {d.status!=="closed"&&<form className="mt-4 grid gap-3 sm:grid-cols-2" action={saveStaffFollowup.bind(null,clientId,inquiryId,d.assignment_revision,crypto.randomUUID(),d.followup?.revision??0,active?"rescheduled":"scheduled")}>
    <label className="font-semibold">Next step<input name="task" defaultValue={active?d.followup?.task:""} maxLength={160} required className={input}/></label>
    <label className="font-semibold">Due date ({label})<input name="due" type="date" defaultValue={active?d.followup?.due:today} min="2000-01-01" max="2100-12-31" required className={input}/></label>
    <button type="submit" className={btn}>{active?"Reschedule follow-up":"Schedule follow-up"}</button>
   </form>}
   {active&&<form className="mt-3" action={saveStaffFollowup.bind(null,clientId,inquiryId,d.assignment_revision,crypto.randomUUID(),d.followup?.revision??0,"completed")}><button type="submit" className={btn}>Complete follow-up</button></form>}
   {d.status==="closed"&&<p className="mt-3 text-sm">Closed leads cannot schedule or reschedule a follow-up; an existing follow-up can be completed.</p>}
  </section>
  <section className={card} aria-label="Lead sales"><h2 className="text-xl font-bold">Sales outcome</h2>
   {!d.sale?.stage&&d.status==="closed"&&<p className="mt-2 rounded-xl bg-orange-100 p-3">Closed, unclassified. {mayEditSale?"Select a stage explicitly; no outcome has been inferred.":"A manager must confirm the outcome."}</p>}
   {d.sale?.stage&&<p className="mt-2 font-semibold">Current stage: {d.sale.stage}{d.sale.agreed!=null?" · Booked $"+amount(d.sale.agreed):""}</p>}
   {mayEditSale?<form className="mt-4 grid gap-3 sm:grid-cols-2" action={saveStaffSale.bind(null,clientId,inquiryId,d.assignment_revision,crypto.randomUUID(),d.sale?.revision??0,d.status,d.status_changed_at)}>
    <label className="font-semibold">Sales stage<select name="stage" defaultValue={initial} required className={input}><option disabled value="">Select a stage</option><option value="new">New</option><option value="contacted">Contacted</option><option value="estimate">Estimate</option><option value="won">Won</option><option value="lost">Lost</option></select></label>
    <label className="font-semibold">Estimate ($)<input name="estimate" inputMode="decimal" defaultValue={amount(d.sale?.estimate)} className={input}/></label>
    <label className="font-semibold">Agreed amount ($, won only)<input name="agreed" inputMode="decimal" defaultValue={amount(d.sale?.agreed)} className={input}/></label>
    <label className="font-semibold">Outcome date ({label}, won/lost only)<input name="outcome" type="date" defaultValue={d.sale?.outcome??today} min={earliest} max={today} className={input}/></label>
    <label className="font-semibold sm:col-span-2">Loss reason (lost only)<input name="reason" defaultValue={d.sale?.reason??""} maxLength={200} className={input}/></label>
    {d.role!=="rep"&&<label className="flex items-start gap-2 sm:col-span-2"><input type="checkbox" className="mt-1" name="distinct" value="yes"/>Manager confirms a distinct sale after reviewing any repeat-contact risk.</label>}
    <p className="text-xs sm:col-span-2">Booked revenue is not payment collection. Enter amounts and dates only for the selected stage.</p>
    <button type="submit" className={btn}>Save sales</button>
   </form>:<p className="mt-3 rounded-xl bg-orange-100 p-3 font-semibold">Manager review required to correct a previously closed sale.</p>}
  </section>
 </div></main>;
}
