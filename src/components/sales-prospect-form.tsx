
"use client";
import { startTransition, useActionState, useState } from "react";
import { saveSalesProspect } from "@/app/compass-sales-actions";
import { allowedStages, salesStageNames, architectStatuses, architectStatusNames, type CompassSalesProspect } from "@/lib/compass-sales";
import { Button } from "@/components/ui/button";
import { channels,websiteChecks } from "@/lib/architect-scorecard";

function Field({label,name,value,type="text",required=false,maxLength,placeholder}: {
  label:string; name:string; value?:string|number|null; type?:string; required?:boolean; maxLength?:number; placeholder?:string;
}) {
  const [draft,setDraft]=useState(String(value??""));
  return <label className="block min-w-0 space-y-1.5 text-sm font-medium">
    <span>{label}{required && <span className="text-orange-700"> *</span>}</span>
    <input className="field min-h-11 w-full min-w-0" type={type} name={name} value={draft} onChange={e=>setDraft(e.target.value)} required={required}
      maxLength={maxLength} placeholder={placeholder} />
  </label>;
}
function Area({label,name,value,required=false,maxLength,placeholder}: {
  label:string; name:string; value?:string|null; required?:boolean; maxLength:number; placeholder?:string;
}) {
  const [draft,setDraft]=useState(value??"");
  return <label className="block min-w-0 space-y-1.5 text-sm font-medium">
    <span>{label}{required && <span className="text-orange-700"> *</span>}</span>
    <textarea className="field min-h-20 w-full resize-y" name={name} value={draft} onChange={e=>setDraft(e.target.value)} required={required} maxLength={maxLength} placeholder={placeholder}/>
  </label>;
}

export function SalesProspectForm({prospect:p,today}:{prospect?:CompassSalesProspect;today:string}) {
  const [state,action,pending] = useActionState(saveSalesProspect,{});
  const [conflict,setConflict]=useState<string>(p?.conflict_status??"unchecked");
  const [stage,setStage]=useState<string>(p?.stage??"discovered");
  const [auditStatus,setAuditStatus]=useState<string>(p?.architect_status??"not_started");
  const savedCadence=p?.architect_cadence??{};
  const sample=Object.values(savedCadence)[0];
  return <form action={action} onSubmit={event=>{
    // React automatically resets a form submitted via the action prop even
    // when the server returns a validation error. Dispatch explicitly in a
    // transition so every entered field stays in place for correction.
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    startTransition(()=>action(data));
  }} className="space-y-5">
    {p && <><input type="hidden" name="id" value={p.id}/><input type="hidden" name="revision" value={p.revision}/></>}
    <section className="surface space-y-4 p-4 sm:p-5">
      <div><h2 className="text-lg font-semibold text-navy-900">Business identity</h2>
        <p className="text-xs text-muted-foreground">One prospect per independent business, not a new client record.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Business name" name="name" value={p?.name} required maxLength={200}/>
        <Field label="Industry" name="industry" value={p?.industry} required maxLength={120}/>
        <Field label="City / market" name="city" value={p?.city} required maxLength={120}/>
        <Field label="State / region" name="state" value={p?.state} required maxLength={80}/>
      </div>
      <Field label="Official website (if verified)" type="url" name="website_url" value={p?.website_url} maxLength={2048} placeholder="https://"/>
    </section>
    <section className="surface space-y-4 p-4 sm:p-5">
      <div><h2 className="text-lg font-semibold text-navy-900">Scout research &amp; fit</h2>
        <p className="text-xs text-muted-foreground">Record what was actually found. Unknown details stay blank; no guessed revenue, contact or capacity.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Public discovery source" name="source_url" type="url" value={p?.source_url} required maxLength={2048} placeholder="https://"/>
        <Field label="Research date" name="researched_on" type="date" value={p?.researched_on??today} required/>
        <Field label="Supporting evidence URL (if different)" type="url" name="evidence_url" value={p?.evidence_url} maxLength={2048}/>
        <Field label="Fit score / 100 (blank if unknown)" name="fit_score" value={p?.fit_score} maxLength={3}/>
      </div>
      <Area label="Verified opportunity / research notes" name="evidence_note" value={p?.evidence_note} required maxLength={3000} placeholder="What was checked, what the public evidence showed, and what remains unknown"/>
      <Area label="Fit score reasoning" name="fit_note" value={p?.fit_note} maxLength={2000} placeholder="Fit /40 · opportunity /30 · maturity /20 · reachability /10"/>
      <label className="block space-y-1.5 text-sm font-medium"><span>Conflict screening</span>
        <select className="field min-h-11 w-full" aria-label="Conflict screening" name="conflict_status" value={conflict} onChange={e=>setConflict(e.target.value)}>
          <option value="unchecked">Unchecked – not ready for outreach</option>
          <option value="clear">Reviewed – clear</option>
          <option value="blocked">Conflict / excluded</option>
        </select>
      </label>
      <Area label="Conflict check basis" name="conflict_note" value={p?.conflict_note} maxLength={1000} placeholder="Existing Compass client/prospect exclusion and approved conflict check; no other-company private data"/>
    </section>
    <section className="surface space-y-4 p-4 sm:p-5">
      <div className="rounded-xl border border-violet-200 bg-violet-50 p-4"><p className="text-xs font-bold uppercase tracking-wider text-violet-800">Architect · Pre-sales</p><h2 className="mt-1 text-lg font-bold text-violet-950">Digital footprint audit</h2>
        <p className="mt-1 text-sm text-violet-900">Record the client-specific audit direction, findings and the internal result. This is not client sharing or outreach approval.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5 text-sm font-medium"><span>Architect audit status</span><select name="architect_status" aria-label="Architect audit status" className="field min-h-11 w-full" value={auditStatus} onChange={e=>setAuditStatus(e.target.value)}>
          {architectStatuses.map(s=><option key={s} value={s}>{architectStatusNames[s]}</option>)}
        </select></label>
        <Field label="Audit check date" name="architect_date" type="date" value={p?.architect_date}/>
      </div>
      <Area label="Architect audit summary & direction" name="architect_summary" value={p?.architect_summary} maxLength={4000} placeholder="Verified footprint gaps, business-specific priorities, recommended 90-day direction; label unknowns"/>
      <Field label="Internal audit result / Executive OS link" name="architect_result_url" type="url" value={p?.architect_result_url} maxLength={2048} placeholder="https://"/>
      <Field label="Supporting evidence link (optional)" name="architect_evidence_url" type="url" value={p?.architect_evidence_url} maxLength={2048} placeholder="https://"/>
      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer font-bold text-sky-900">Edit public website grade (optional)</summary>
        <input type="hidden" name="website_review_edit" value="v1"/>
        <p className="my-2 text-sm text-muted-foreground">Ten public-facing checks, each 0–10. Record actual observed evidence and sampled scope. Do not claim mobile, speed, backend or rankings tested from a public screenshot. Leave all fields blank if not assessed.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Website review date" type="date" name="website_review_asof" value={p?.architect_website_review?.asOf}/>
          <Field label="Website review source" type="url" name="website_review_source" value={p?.architect_website_review?.source} maxLength={2048}/>
        </div>
        <Area label="Website grade scope and evidence" name="website_review_scope" value={p?.architect_website_review?.scope} maxLength={1000}/>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">{websiteChecks.map(([key,label])=><Field key={key} label={label+" (0–10)"} name={"website_review_"+key} value={p?.architect_website_review?.scores[key]} maxLength={2}/>)}</div>
      </details>
      <details className="rounded-xl border p-4">
        <summary className="cursor-pointer font-bold text-sky-900">Edit verified publishing counts (optional)</summary>
        <input type="hidden" name="cadence_edit" value="v1"/>
        <p className="my-2 text-sm text-muted-foreground">Use the same 28 complete days, ending before the audit date. A count is a complete count of unique published items with a source. Set 0 only when verified zero, otherwise leave both fields blank. Social includes Reels, not in addition.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Observation window start" type="date" name="cadence_start" value={sample?.start}/>
          <Field label="Observation window end (inclusive)" type="date" name="cadence_end" value={sample?.end}/>
        </div>
        {channels.map(c=><div key={c.id} className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Field label={c.label+" actual (28 days)"} name={"cadence_"+c.id+"_count"} value={savedCadence[c.id]?.count} maxLength={10}/>
          <Field label={c.label+" verified source"} name={"cadence_"+c.id+"_source"} type="url" value={savedCadence[c.id]?.source} maxLength={2048}/>
        </div>)}
      </details>
      <p className="text-xs text-muted-foreground">Ready for sales requires a date, summary and actual result link. Use the change note to identify what Architect checked and what remains open.</p>
    </section>
    <section className="surface space-y-4 p-4 sm:p-5">
      <div><h2 className="text-lg font-semibold text-navy-900">Published business contact</h2>
        <p className="text-xs text-muted-foreground">Public business/professional details only. This workspace never sends email, text messages, or calls.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Contact name (public)" name="contact_name" value={p?.contact_name} maxLength={120}/>
        <Field label="Role (public)" name="contact_role" value={p?.contact_role} maxLength={120}/>
        <Field label="Business email" type="email" name="business_email" value={p?.business_email} maxLength={254}/>
        <Field label="Business phone" name="business_phone" value={p?.business_phone} maxLength={40}/>
      </div>
      <Field label="Public contact source (required if contact entered)" type="url" name="contact_source_url" value={p?.contact_source_url} maxLength={2048}/>
    </section>
    <section className="surface space-y-4 p-4 sm:p-5">
      <div><h2 className="text-lg font-semibold text-navy-900">Pipeline &amp; next action</h2>
        <p className="text-xs text-muted-foreground">Record factual progress and evidence. Approval is a record, not an automated send. Move one step at a time.</p></div>
      {p && <label className="block space-y-1.5 text-sm font-medium">
        <span>Stage</span>
        <select name="stage" aria-label="Stage" className="field min-h-11 w-full" value={stage} onChange={e=>setStage(e.target.value)}>
          {allowedStages(p.stage).map(s=><option key={s} value={s}>{salesStageNames[s]}</option>)}
        </select>
      </label>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Next owner / specialist" name="next_owner" value={p?.next_owner??"Scout"} required maxLength={100}/>
        <Field label="Next action date (if agreed)" name="due_on" value={p?.due_on} type="date"/>
      </div>
      <Area label="Next action (required while open)" name="next_action" value={p?.next_action} maxLength={1000} placeholder="Verify source, prepare audit, or follow up on an explicitly authorized conversation"/>
      <Field label="Estimated deal value, USD (optional)" name="deal_value" value={p?.deal_value_cents===null || p?.deal_value_cents===undefined?"":(p.deal_value_cents/100).toFixed(2)} maxLength={12}/>
      {p && (p.suppressed_at ? <div role="status" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        Do not contact: {p.suppression_reason}. This suppression cannot be removed in this workflow.
      </div> : <Area label="Do not contact / opt-out reason (optional; permanent hold)" name="suppression_reason" maxLength={1000} placeholder="Enter only a verified decline, opt-out or suppression reason; this closes the open record"/> )}
      <Area label={p?"Change note / approval or activity evidence":"Intake note"} name="last_change_note" required maxLength={2000} placeholder={p?"What actually changed, when, and what source supports it":"Who researched this, what was verified and why Scout should consider it"}/>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="accent" type="submit" className="min-h-12 px-6 text-base font-bold" disabled={pending}>{pending?"Saving…":p?"Save update":"Add prospect"}</Button>
        {state.error && <p role="alert" className="min-w-0 text-sm text-red-700">{state.error}</p>}
      </div>
    </section>
  </form>;
}
