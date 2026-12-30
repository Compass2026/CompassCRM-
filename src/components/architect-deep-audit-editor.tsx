"use client";
import { useActionState,startTransition,useState } from "react";
import {saveClientVisibilityAudit} from "@/app/client-visibility-audit-actions";
import { saveArchitectFinding } from "@/app/architect-deep-audit-actions";
import { auditChecks,auditStatuses,statusNames,visibilityPlatform,allowedVisibilityKinds,visibilityNames,type VisibilityKind,type VisibilityObservation,type DeepAuditEvidence,type AuditCheckId,type AuditFinding } from "@/lib/architect-deep-audit";
function VisibilityFields({id,initial}:{id:AuditCheckId;initial?:VisibilityObservation}){
 const [kind,setKind]=useState<VisibilityKind|"">(initial?.kind??"");
 const platform=visibilityPlatform(id);
 if(!platform)return null;
 return <fieldset className="space-y-3 rounded-xl border-2 border-sky-300 bg-sky-50 p-3">
 <legend className="px-2 font-bold text-navy-900">Actual search visibility · {platform[1]}</legend>
 <label className="block min-w-0 space-y-1 font-semibold">Observed presence<select className="field min-h-11 w-full" name="presence" aria-label="Observed presence" value={kind} onChange={e=>setKind(e.target.value as VisibilityKind)} required><option value="">Choose actual result</option>{allowedVisibilityKinds(id).map(k=><option value={k} key={k}>{visibilityNames[k]}</option>)}</select></label>
 <label className="block space-y-1 font-semibold">Exact search query or AI prompt<input className="field min-h-11 w-full" name="query" aria-label="Exact search query or AI prompt" defaultValue={initial?.query??""} maxLength={400} required/></label>
 <div className="grid gap-3 sm:grid-cols-2">
 <label className="block min-w-0 space-y-1 font-semibold">Market or query location<input className="field min-h-11 w-full" name="market" aria-label="Market or query location" defaultValue={initial?.market??""} maxLength={200} required placeholder="Actual location or scope"/></label>
 <label className="block min-w-0 space-y-1 font-semibold">Device, surface or AI model/mode<input className="field min-h-11 w-full" name="environment" aria-label="Device, surface or AI model/mode" defaultValue={initial?.environment??""} maxLength={160} required placeholder="Exact device/provider/model/mode"/></label>
 </div>
 {kind==="ranked"&&<label className="block space-y-1 font-semibold">Actually observed rank (1–1000)<input type="number" className="field min-h-11 w-full" name="rank" aria-label="Actually observed rank (1–1000)" min={1} max={1000} step={1} defaultValue={initial?.rank??""} required/></label>}
 {platform[2]==="ai"&&kind==="mentioned"&&<label className="block space-y-1 font-semibold">Actual cited public URL (if present)<input type="url" className="field min-h-11 w-full" name="citation_url" aria-label="Actual cited public URL (if present)" defaultValue={initial?.citation_url??""} maxLength={2048}/></label>}
 <p className="text-sm text-muted-foreground">Listing presence is not rank. AI mention is not a ranking. For sampled absence state range/limit in scope. If inaccessible, use unavailable and record source attempted.</p>
 </fieldset>;
}
function SourceFields({clientId,finding}:{clientId?:string;finding?:AuditFinding}){
 const [kind,setKind]=useState(finding?.source_kind??"public");
 return <div className="space-y-3">
 {clientId&&<label className="block space-y-1 font-semibold">Evidence source type<select name="source_kind" aria-label="Evidence source type" className="field min-h-11 w-full" value={kind} onChange={e=>setKind(e.target.value as "client_record"|"public")}><option value="public">Public URL</option><option value="client_record">Authorized same-client CRM record</option></select></label>}
 <label key={kind} className="block space-y-1 font-semibold">{kind==="client_record"?"Same-client CRM path":"Public source URL"}<input className="field min-h-11 w-full" name="source" aria-label={kind==="client_record"?"Same-client CRM path":"Public source URL"} type={kind==="client_record"?"text":"url"} defaultValue={(finding?.source_kind??"public")===kind?finding?.source??"":""} maxLength={2048} required placeholder={kind==="client_record"?"/clients/"+clientId+"/growth":"https://"}/></label>
 {kind==="client_record"&&<p className="text-sm text-muted-foreground">Use only an existing authorized CRM path for this client, never credentials, another client&apos;s record or share URL.</p>}
 </div>;
}
export function ArchitectDeepAuditEditor({id,revision,today,evidence,client=false}:{id:string;revision:number;today:string;evidence:DeepAuditEvidence;client?:boolean}){
 const [state,action,pending]=useActionState(client?saveClientVisibilityAudit:saveArchitectFinding,{});
 const [selected,setSelected]=useState<AuditCheckId>(auditChecks[0]!.id);
 const finding=evidence[selected];
 return <details className="surface min-w-0 p-4 sm:p-5">
  <summary className="cursor-pointer text-lg font-bold text-navy-900">Record or revise an evidence finding</summary>
  <form className="mt-4 space-y-4" action={action} onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);startTransition(()=>action(data));}}>
   <input type="hidden" name="id" value={id}/><input type="hidden" name="revision" value={revision}/>{client&&<input type="hidden" name="kind" value="finding"/>}
   <p className="text-sm text-muted-foreground">Private administrative evidence only. An unavailable check requires a source attempted and clear limitation. This updates only the selected check, not the sales stage, and keeps previous snapshots.</p>
   <label className="block space-y-1 font-semibold">Audit check<select className="field min-h-11 w-full" name="check_id" aria-label="Audit check" value={selected} onChange={e=>setSelected(e.target.value as AuditCheckId)}>{auditChecks.map(c=><option key={c.id} value={c.id}>{c.group} · {c.label}</option>)}</select></label>
   <div key={selected} className="space-y-3">
    <p className="text-sm text-muted-foreground">{auditChecks.find(c=>c.id===selected)?.method}</p>
    <div className="grid gap-3 sm:grid-cols-2">
     <label className="block min-w-0 space-y-1 font-semibold">Evidence status<select name="status" aria-label="Evidence status" className="field min-h-11 w-full" defaultValue={finding?.status??""} required><option value="">Choose actual status</option>{auditStatuses.map(s=><option key={s} value={s}>{statusNames[s]}</option>)}</select></label>
     <label className="block min-w-0 space-y-1 font-semibold">Observation date<input name="observed_on" aria-label="Observation date" className="field min-h-11 w-full min-w-0" type="date" max={today} defaultValue={finding?.observed_on??""} required/></label>
    </div>
    <SourceFields clientId={client?id:undefined} finding={finding}/>
    <label className="block space-y-1 font-semibold">Actual observation<textarea className="field min-h-24 w-full resize-y" name="observation" aria-label="Actual observation" defaultValue={finding?.observation??""} maxLength={1200} required placeholder="Actual result or attempted check; use factual language."/></label>
    <label className="block space-y-1 font-semibold">Scope and limits<textarea className="field min-h-20 w-full resize-y" name="scope" aria-label="Scope and limits" defaultValue={finding?.scope??""} maxLength={600} required placeholder="Pages, query, date/device/location, sample limits and what remains unknown."/></label>
    <label className="block space-y-1 font-semibold">Corrective action / next step<textarea className="field min-h-20 w-full resize-y" name="corrective_action" aria-label="Corrective action / next step" defaultValue={finding?.corrective_action??""} maxLength={600} required placeholder="Specific improvement, next evidence check or maintain verified strength."/></label>
    <VisibilityFields id={selected} initial={finding?.visibility}/>
   </div>
   <label className="block space-y-1 font-semibold">Change note<input className="field min-h-11 w-full" name="change_note" aria-label="Change note" maxLength={1000} required placeholder="Why this check is being recorded or corrected"/></label>
   {state.error&&<p role="alert" className="rounded-lg border-2 border-red-300 bg-red-50 p-3 text-red-800">{state.error}</p>}
   <button type="submit" disabled={pending} className="rounded-xl bg-navy-900 px-5 py-3 text-sm font-bold text-white">{pending?"Saving…":"Save one evidence check"}</button>
  </form>
 </details>;
}
