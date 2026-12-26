"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

type Choice = { id: string; name: string };
type Props = {
  client: string;
  assigned: boolean;
  stopped: boolean;
  paused: boolean;
  revision: number;
  brands: Choice[];
  accounts: (Choice & { platform: string })[];
  checks: { brand_id: string | null; account_id: string | null; channel: string; paused: boolean }[];
};

const limits = [
  ["stills","Facebook stills",3], ["reels","Reels",2], ["google","Google posts",5],
  ["blogs","Blogs",3], ["refreshes","Monthly refreshes",1],
] as const;

export function AuthorityControls({ client, assigned, stopped, paused, revision, brands, accounts, checks }: Props) {
  const [action, setAction] = useState("assign");
  const [channel, setChannel] = useState("facebook");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const router = useRouter();
  const program = ["verify","pause_program","resume_program"].includes(action);
  const field = "w-full rounded-md border bg-background px-3 py-2 text-sm";
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const reason = String(data.get("reason") || "").trim();
    if (busy) return;
    setBusy(true);
    try {
      const args = Object.fromEntries(Array.from(data.entries()).filter(([key]) => key !== "reason")
        .map(([key,v]) => [key,String(v) || null]));
      const { error } = await createClient().rpc("authority_admin", { cid:client, op:action, reason, args:{...args,revision} });
      if (error) throw new Error(error.message);
      form.reset();
      setAction("assign");
      setMessage("Change recorded. No external bookings were edited.");
      router.refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Unable to save. Reload to check the package.");
    } finally { setBusy(false); }
  }
  return (
    <details className="border-t pt-3">
      <summary className="cursor-pointer text-sm font-medium">Manage service package</summary>
      <form onSubmit={save} className="mt-3 max-w-xl space-y-3">
        <label className="block text-sm">Action
          <select className={field} value={action} onChange={e=>{setAction(e.target.value);setMessage("");}}>
            <option value="assign">Assign a standard</option>
            {assigned && <>
              <option value="exception">Set custom quantities</option>
              {!stopped && <option value={paused?"resume":"pause"}>{paused?"Resume next week":"Pause new work"}</option>}
              <option value={stopped?"clear_stop":"stop"}>{stopped?"Clear emergency stop":"Emergency stop"}</option>
              <option value="verify">Verify a program and channel</option>
              <option value="pause_program">Pause a program channel</option>
              <option value="resume_program">Resume a program channel</option>
            </>}
          </select>
        </label>
        {action==="assign" && <select name="code" aria-label="Delivery standard" className={field}>
          <option value="standard">Weekly standard</option>
          <option value="social_only">Social only, no blogs or refreshes</option>
        </select>}
        {action==="exception" && <div className="grid grid-cols-2 gap-3">
          {limits.map(([key,title,max])=><label className="text-sm" key={key}>{title}
            <input name={key} className={field} type="number" min={0} max={max} defaultValue={max} required />
          </label>)}
        </div>}
        {program && <>
          {brands.length>0 && <select aria-label="Approved brand" name="brand" className={field} required defaultValue="">
            <option value="">Select approved brand</option>
            {brands.map(b=><option value={b.id} key={b.id}>{b.name}</option>)}
          </select>}
          <select aria-label="Program channel" name="channel" className={field} value={channel} onChange={e=>setChannel(e.target.value)}>
            <option value="facebook">Facebook</option><option value="google_business">Google Business Profile</option>
            <option value="blog">Blog</option><option value="web_page">Page refresh</option>
          </select>
          {action==="verify" && ["facebook","google_business"].includes(channel) &&
            <select key={channel} name="account" aria-label="Verified destination" required className={field} defaultValue="">
              <option value="">Select the exact verified destination</option>
              {accounts.filter(a=>a.platform===channel).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
            </select>}
        </>}
        {action==="stop" && <p className="text-sm text-red-700">Stops new work and new V3 claims. Manually check anything already sent to a provider.</p>}
        {action==="clear_stop" && <p className="text-sm">Approved delivery can resume. New work stays paused.</p>}
        {action==="pause" && <p className="text-sm">Approved delivery will continue.</p>}
        <label className="block text-sm">Reason or verification evidence
          <textarea name="reason" minLength={6} maxLength={500} required className={field} />
        </label>
        <label className="flex gap-2 text-sm"><input type="checkbox" required />I checked this client, scope and action.</label>
        <Button type="submit" disabled={busy}>{busy?"Saving…":"Record change"}</Button>
      </form>
      <p role="status" className="mt-2 text-sm">{message}</p>
      {checks.map(c=><p key={c.channel+String(c.brand_id)} className="mt-1 text-sm">
        {brands.find(b=>b.id===c.brand_id)?.name ?? "Primary site"} · {c.channel.replace("_"," ")} · {c.paused?"Paused":"Verification recorded"}
        {c.account_id && " · "+(accounts.find(a=>a.id===c.account_id)?.name ?? "Check connection")}
      </p>)}
    </details>
  );
}
