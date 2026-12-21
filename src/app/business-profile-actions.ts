"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamMember } from "@/lib/team";
import { citationsEnabled } from "@/lib/citations-flag";
import { isUuid } from "@/lib/tasks";
import { BUSINESS_PROFILES, PROFILE_ACCESS, profileUrl, type ProfileAccess } from "@/lib/business-profiles";

export type BusinessProfileFormState = { message?: string; success?: boolean };

export async function saveBusinessProfile(
  clientId: string, providerKey: string, _state: BusinessProfileFormState, form: FormData,
): Promise<BusinessProfileFormState> {
  const provider = BUSINESS_PROFILES.find((item) => item.key === providerKey);
  if (!citationsEnabled() || !isUuid(clientId) || !provider) return { message: "Business profile unavailable." };
  const db = await createClient();
  if (!(await getCurrentTeamMember(db))) return { message: "Only Compass team members can make changes here." };
  const { data: client } = await db.from("clients").select("id").eq("id", clientId).maybeSingle();
  if (!client) return { message: "Client unavailable." };

  const raw = form.get("access_status");
  if (typeof raw !== "string" || !Object.hasOwn(PROFILE_ACCESS, raw)) return { message: "Choose an access status." };
  const status = raw as ProfileAccess;
  const get = (key: string) => String(form.get(key) ?? "").trim();
  const publicInput = get("profile_url");
  const manageInput = get("manage_url");
  const publicUrl = profileUrl(publicInput, provider);
  const manageUrl = profileUrl(manageInput, provider);
  if ((publicInput && !publicUrl) || (manageInput && !manageUrl)) {
    return { message: "Use an official HTTPS link for this platform without login tokens." };
  }
  const note = get("scope_note");
  if (note.length > 500) return { message: "Keep the access note to 500 characters." };
  if (status === "verified" && form.get("confirm_access") !== "on") return { message: "Confirm you checked the platform’s management dashboard." };
  if (status === "verified" && !note) return { message: "Record the account or locations you verified and the role you can use." };
  if (status === "not_applicable" && !note) return { message: "Record why this platform does not apply." };

  const { error } = await db.from("client_business_profiles").upsert({
    client_id: clientId, provider: provider.key, access_status: status,
    profile_url: publicUrl, manage_url: manageUrl, scope_note: note,
  }, { onConflict: "client_id,provider" });
  if (error) return { message: "Could not save this profile. Refresh and try again." };
  revalidatePath(`/clients/${clientId}/citations`);
  return { success: true, message: "Business profile saved." };
}
