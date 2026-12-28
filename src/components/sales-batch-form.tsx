
"use client";
import { startTransition,useActionState,useState } from "react";
import { addSalesBatch } from "@/app/compass-sales-actions";
import { Button } from "@/components/ui/button";
import { batchFields } from "@/lib/compass-sales";

export function SalesBatchForm() {
  const [raw,setRaw]=useState("");
  const [state,action,pending]=useActionState(addSalesBatch,{});
  return <form action={action} onSubmit={event=>{event.preventDefault();const data=new FormData(event.currentTarget);startTransition(()=>action(data));}} className="surface space-y-4 p-4 sm:p-5">
    <p className="text-sm text-muted-foreground">Paste 1–20 source-backed researched prospects as a JSON array. All enter Discovered. No outreach, approvals or client records are created. If any row is invalid or a duplicate, none of the batch is inserted.</p>
    <label className="block space-y-2 text-sm font-medium">
      <span>Prospect JSON</span>
      <textarea className="field min-h-64 w-full resize-y font-mono text-xs" name="prospects" maxLength={250000} value={raw}
        onChange={e=>setRaw(e.target.value)} required placeholder={'[{"name":"…","industry":"…","city":"…","state":"…","source_url":"https://…","evidence_note":"…","researched_on":"YYYY-MM-DD","next_action":"…","last_change_note":"…"}]'}/>
    </label>
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Supported intake fields</summary>
      <p className="mt-2 break-words font-mono text-xs">{batchFields.join(", ")}</p>
      <p className="mt-2 text-xs text-muted-foreground">Required: name, industry, city, state, source_url, evidence_note, researched_on, next_action, last_change_note. next_owner and conflict_status default to Scout and unchecked. Leave unknown fields omitted or null. A fit score needs its basis; any published contact needs a public contact_source_url.</p>
    </details>
    <Button type="submit" variant="accent" className="min-h-12 px-6 text-base font-bold" disabled={pending}>{pending?"Checking and adding…":"Add discovered prospects"}</Button>
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
  </form>;
}
