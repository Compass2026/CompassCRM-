"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamMember } from "@/lib/team";
import { isUuid } from "@/lib/tasks";
import { readStrategyForm } from "@/lib/growth-strategy";

export type StrategyFormResult = { error?: string };

// A signed-in teammate adds a new internal revision. The route's client is
// bound by the server; no arbitrary hidden client-id form field is accepted.
export async function saveGrowthStrategy(clientId: string, _previous: StrategyFormResult, form: FormData): Promise<StrategyFormResult> {
  const db = await createClient();
  if (!(await getCurrentTeamMember(db))) return { error: "Only Compass teammates can save internal growth strategy." };
  if (!isUuid(clientId)) return { error: "Invalid client." };
  const checked = readStrategyForm(clientId, form);
  if ("error" in checked) return checked;
  const { data: client, error: clientError } = await db.from("clients").select("id,service_scope").eq("id", clientId).maybeSingle();
  if (clientError || !client) return { error: "The client is unavailable. No strategy was saved." };
  if (client.service_scope !== "full") return { error: "This client is not enrolled in full-service growth planning." };
  const saved = await db.from("client_growth_strategy_revisions").insert(checked.row).select("revision").single();
  if (saved.error?.code === "23505") return { error: "The strategy changed while you were editing. Reload and review the newest version." };
  if (saved.error || !saved.data) return { error: "The strategy could not be saved. Reload and confirm the current revision before retrying." };
  const path = "/clients/" + clientId + "/growth-strategy";
  revalidatePath(path);
  redirect(path + "?quarter=" + checked.row.quarter_start + "&saved=" + saved.data.revision);
}
