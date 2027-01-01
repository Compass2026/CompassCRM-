"use client";
import {useActionState} from "react";
import {saveReview} from "@/app/(app)/true-north/actions";
import {STATUSES,type Review,type Scope,type SourceKey} from "@/lib/true-north-readiness";
export function ReviewForm({clientId,scope,source,review}:{clientId:string;scope:Scope;source:SourceKey;review?:Review}){
 const [state,action,pending]=useActionState(saveReview.bind(null,clientId,scope.kind,scope.id,source,(review?.revision??0)+1),{});
 return <form action={action} className="space-y-3 border-t pt-3">
  <div className="grid gap-3 sm:grid-cols-3">
   <label className="text-sm">Readiness status<select className="field-sm block w-full" name="status" defaultValue={review?.status??"unreviewed"}>{Object.entries(STATUSES).map(([k,label])=><option key={k} value={k} disabled={k==="verified"&&scope.unresolved}>{label}</option>)}</select></label>
   <label className="text-sm">Data through<input className="field-sm block w-full" type="date" name="data_through" defaultValue={review?.data_through??""}/></label>
   <label className="text-sm">Actual baseline date<input className="field-sm block w-full" type="date" name="baseline_on" defaultValue={review?.baseline_on??""}/></label>
  </div>
  <label className="block text-sm">Exact account / property / profile / permission<input className="field-sm block w-full" name="identity_note" maxLength={400} defaultValue={review?.identity_note??""}/></label>
  <label className="block text-sm">Evidence, measured window or why N/A<textarea className="field-sm block w-full" name="evidence_note" rows={3} maxLength={1600} defaultValue={review?.evidence_note??""}/></label>
  <label className="block text-sm">Next action<input className="field-sm block w-full" name="next_action" maxLength={600} defaultValue={review?.next_action??""}/></label>
  <p className="text-xs text-slate-600">Verify native read access and actual matching data. Never enter a password or token. Saving records a review only; it does not change connected accounts.</p>
  {state.error&&<p role="alert" className="text-sm font-bold text-red-700">{state.error}</p>}{state.saved&&<p role="status" className="text-sm font-bold text-green-700">Saved. Prior review retained.</p>}
  <button className="rounded-lg bg-[#102B4E] px-4 py-2 font-bold text-white disabled:opacity-50" disabled={pending}>{pending?"Saving…":"Save review"}</button>
 </form>;
}
