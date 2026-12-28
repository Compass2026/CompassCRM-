
"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { readSalesForm, readSalesBatch } from "@/lib/compass-sales";
import { isUuid } from "@/lib/tasks";

export type SalesFormResult = { error?: string };

function describeError(error: { code?: string; message: string }) {
  if (error.message.includes("existing_client")) return "This business already matches an active, launching or paused Compass client. No prospect was created.";
  if (error.code === "23505") return "A prospect with this business identity or website is already recorded. Look it up rather than adding a duplicate.";
  if (error.message.includes("suppression_cannot_be_removed")) return "Suppression cannot be removed through this workflow.";
  if (error.message.includes("invalid_stage_transition")) return "Move only to the next factual stage or mark lost.";
  if (error.code === "23514") return "A required evidence, stage or field check failed. Nothing was saved.";
  if (error.code === "42501") return "Only Compass administrators may change agency sales records.";
  return "Sales could not be saved. No success is recorded; retry after checking the current record.";
}

export async function saveSalesProspect(_previous: SalesFormResult, form: FormData): Promise<SalesFormResult> {
  const db = await salesAdminClient();
  const id = String(form.get("id") ?? "");
  const update = id !== "";
  if (update && !isUuid(id)) return {error:"Invalid prospect. Reload the record."};
  const result = update ? await db.from("compass_sales_prospects").select("*").eq("id",id).maybeSingle() : null;
  if (update && (!result?.data || result.error)) return {error:"The prospect is unavailable. Reload before changing it."};
  const current = result?.data ?? undefined;
  if (current && Number(form.get("revision")) !== current.revision)
    return {error:"This record changed. Reload and review the latest history before saving."};
  const checked = readSalesForm(form,current);
  if ("error" in checked) return checked;
  const saved = current
    ? await db.from("compass_sales_prospects")
        .update({...checked.row,stage:checked.stage,suppression_reason:checked.suppression_reason})
        .eq("id",current.id).eq("revision",current.revision).select("id").maybeSingle()
    : await db.from("compass_sales_prospects").insert(checked.row).select("id").single();
  if (saved.error) return {error:describeError(saved.error)};
  if (!saved.data) return {error:"The prospect changed while saving. Reload the current record."};
  revalidatePath("/sales");
  revalidatePath("/sales/"+saved.data.id);
  redirect("/sales/"+saved.data.id+"?saved=1");
}

export async function addSalesBatch(_previous: SalesFormResult, form: FormData): Promise<SalesFormResult> {
  const db=await salesAdminClient();
  const raw=form.get("prospects");
  const batch=readSalesBatch(typeof raw==="string"?raw:"");
  if("error" in batch) return batch;
  // One PostgREST insert is one transaction. A duplicate or invalid row
  // rejects the entire batch instead of silently saving a partial cohort.
  const result=await db.from("compass_sales_prospects").insert(batch.rows).select("id");
  if(result.error) return {error:describeError(result.error)+" No partial batch was added."};
  if(result.data?.length!==batch.rows.length) return {error:"The batch receipt is incomplete. Check Sales records before retrying."};
  revalidatePath("/sales");
  redirect("/sales?added="+batch.rows.length);
}
