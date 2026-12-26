"use client";

import { useActionState, useState } from "react";
import { saveBusinessProfile } from "@/app/business-profile-actions";
import { PROFILE_ACCESS, type BusinessProfileAccess, type BusinessProfile, type ProfileAccess } from "@/lib/business-profiles";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";

export function BusinessProfileForm({ clientId, provider, record }: {
  clientId: string; provider: BusinessProfile["key"]; record?: BusinessProfileAccess;
}) {
  const [state, action, pending] = useActionState(saveBusinessProfile.bind(null, clientId, provider), {});
  const [status, setStatus] = useState<ProfileAccess>(record?.access_status ?? "unchecked");
  return <details>
    <summary className="cursor-pointer text-sm font-medium underline underline-offset-2">Edit access and links</summary>
    <form action={action} onReset={(event) => event.preventDefault()} className="mt-3 space-y-3 border-t pt-3">
      <label className="block space-y-1 text-sm">Agency access
        <select className="block w-full rounded-md border bg-background p-2" name="access_status" value={status} onChange={(event) => setStatus(event.target.value as ProfileAccess)}>
          {Object.entries(PROFILE_ACCESS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-sm">Public profile URL
        <Input name="profile_url" type="url" defaultValue={record?.profile_url ?? ""} maxLength={2000} placeholder="https://" />
      </label>
      <label className="block space-y-1 text-sm">Direct management URL
        <Input name="manage_url" type="url" defaultValue={record?.manage_url ?? ""} maxLength={2000} placeholder="https://" />
      </label>
      <label className="block space-y-1 text-sm">Account, locations and role, or why it does not apply
        <Textarea name="scope_note" defaultValue={record?.scope_note ?? ""} maxLength={500} placeholder="Example: Manager for the Wichita profile only. Do not enter passwords or codes." />
      </label>
      {status === "verified" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm_access" className="mt-1" required />I confirmed Compass can manage the account or locations listed above.</label>}
      {state.message && <p role={state.success ? "status" : "alert"} className={state.success ? "text-sm text-emerald-700" : "text-sm text-red-700"}>{state.message}</p>}
      <Button size="sm" disabled={pending}>{pending ? "Saving…" : "Save profile"}</Button>
    </form>
  </details>;
}
