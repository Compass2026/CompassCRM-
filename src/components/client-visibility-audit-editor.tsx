"use client";
import {startTransition,useActionState} from "react";
import {saveClientVisibilityAudit} from "@/app/client-visibility-audit-actions";
import {websiteChecks} from "@/lib/architect-scorecard";
import type {ClientAuditRevision} from "@/lib/client-visibility-audit";
export function ClientVisibilityAuditEditor({id,current,today,baseline}:{id:string;current:ClientAuditRevision|null;today:string;baseline:boolean}){
 const [state,action,pending]=useActionState(saveClientVisibilityAudit,{});
 const version=current?.revision??0;
 const submit=(event:React.FormEvent<HTMLFormElement>)=>{event.preventDefault();const data=new FormData(event.currentTarget);startTransition(()=>action(data));};
 const hidden=(kind:string)=><><input type="hidden" name="id" value={id}/><input type="hidden" name="revision" value={version}/><input type="hidden" name="kind" value={kind}/></>;
 const note=<label className="block space-y-1 font-semibold">Change note<input className="field min-h-11 w-full" name="change_note" required maxLength={1000}/></label>;
 const button=(label:string)=><button type="submit" disabled={pending} className="rounded-xl bg-navy-900 px-5 py-3 text-sm font-bold text-white">{pending?"Saving…":label}</button>;
 return <div className="space-y-3">
 {state.error&&<p role="alert" className="rounded-xl border-2 border-orange-400 bg-orange-50 p-3">{state.error}</p>}
 <details className="surface p-4 sm:p-5"><summary className="cursor-pointer text-lg font-bold">Record sampled website grade</summary>
 <form className="mt-4 space-y-3" onSubmit={submit} action={action}>{hidden("website")}
 <p className="text-sm text-muted-foreground">Ten public 0–10 checks, actual date and scope. No proxy scores or inferred QA from a partial sample.</p>
 <label className="block space-y-1 font-semibold">Website review date<input className="field min-h-11 w-full" name="website_review_asof" type="date" max={today} defaultValue={current?.website_review?.asOf??""} required/></label>
 <label className="block space-y-1 font-semibold">Website review source<input className="field min-h-11 w-full" name="website_review_source" type="url" defaultValue={current?.website_review?.source??""} maxLength={2048} required/></label>
 <label className="block space-y-1 font-semibold">Website review scope<textarea className="field min-h-24 w-full" name="website_review_scope" maxLength={1000} defaultValue={current?.website_review?.scope??""} required/></label>
 <div className="grid gap-2 sm:grid-cols-2">{websiteChecks.map(([key,label])=><label key={key} className="block space-y-1 font-semibold">{label} (0–10)<input className="field min-h-11 w-full" name={"website_review_"+key} type="number" min={0} max={10} step={1} defaultValue={current?.website_review?.scores[key]??""} required/></label>)}</div>
 {note}{button("Save website observation")}</form></details>
 <details className="surface p-4 sm:p-5"><summary className="cursor-pointer text-lg font-bold">Record 30 / 60 / 90-day roadmap</summary><form action={action} onSubmit={submit} className="mt-4 space-y-3">{hidden("roadmap")}
 {([30,60,90] as const).map(day=><label className="block space-y-1 font-semibold" key={day}>Day {day} next step<textarea className="field min-h-20 w-full" name={"plan_"+day} maxLength={1000} defaultValue={current?.["plan_"+day as "plan_30"|"plan_60"|"plan_90"]??""}/></label>)}
 {note}{button("Save roadmap revision")}</form></details>
 {!baseline&&(current&&(Object.keys(current.evidence).length>0||current.website_review))&&<details className="surface border-2 border-emerald-400 bg-emerald-50 p-4 sm:p-5"><summary className="cursor-pointer text-lg font-bold">Freeze first observed baseline</summary>
 <form action={action} onSubmit={submit} className="mt-4 space-y-3">{hidden("baseline")}
 <p className="text-sm">Freeze the current actual recorded snapshot once. A baseline captured today for an existing client is not a reconstructed pre-engagement Day Zero. Future observations are new revisions.</p>
 <label className="flex items-start gap-2 font-semibold"><input name="confirm_baseline" value="yes" type="checkbox" required/> Confirm current observed snapshot as the immutable baseline</label>
 {note}{button("Freeze observed baseline")}</form></details>}
 </div>;
}
