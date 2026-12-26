import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { AuthorityControls } from "./authority-controls";

export async function AuthorityServicePackage({ clientId, onPlan = false }: { clientId: string; onPlan?: boolean }) {
  const db = await createClient();
  const [scope, client, review, admin] = await Promise.all([
    db.from("client_authority_packages").select("*").eq("client_id",clientId).maybeSingle(),
    db.from("clients").select("service_scope").eq("id",clientId).maybeSingle(),
    db.from("client_onboarding_items").select("status").eq("client_id",clientId).eq("item_key","authority_package").maybeSingle(),
    db.rpc("is_team_admin"),
  ]);
  const unavailable = <p role="alert">Service package unavailable. Reload before confirming scope.</p>;
  if (scope.error || client.error || review.error || !client.data) return unavailable;
  const pkg = scope.data;
  if (client.data.service_scope !== "full" || (!pkg && !admin.data)) return null;
  const [standard, history, brands, accounts, checks, members] = await Promise.all([
    db.from("authority_standards").select("*").eq("code",pkg?.standard_code ?? "standard").maybeSingle(),
    db.from("authority_package_history").select("id,happened_at,actor,action,reason").eq("client_id",clientId).order("id",{ascending:false}).limit(20),
    db.from("client_brand_workspaces").select("id,name").eq("client_id",clientId).eq("status","approved"),
    db.from("social_accounts").select("id,display_name,platform,publish_page_id").eq("client_id",clientId).not("publish_verified_at","is",null),
    db.from("authority_program_checks").select("brand_id,channel,account_id,paused").eq("client_id",clientId),
    db.from("team_members").select("id,name"),
  ]);
  if (!standard.data || history.error || checks.error || brands.error || accounts.error) return unavailable;
  const s = standard.data;
  const status = !pkg ? "Unassigned" : pkg.stopped_at ? "Emergency stop" : pkg.paused_at ? "Paused" :
    review.data?.status === "verified" ? "Scope verified" : "Review required";
  return (
    <section className="surface space-y-3 p-5 lg:col-span-2" data-authority-package={pkg?.package_key ?? "none"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Authority Engine service package</h3>
        <span className="rounded bg-muted px-2 py-1 text-xs font-medium">{status}</span>
      </div>
      {pkg && <p className="text-sm">
        Weekly limits of {s.stills} Facebook stills, {s.reels} Facebook Reels, {s.google} Google Business Profile posts and {s.blogs} blogs,
        plus {s.refreshes} webpage refresh per month. Businesses sharing a Google listing rotate within its weekly limit.
      </p>}
      <p className="text-xs text-muted-foreground">
        Confirm each program and destination before activation. Service restrictions still apply.
        {onPlan && <Link className="ml-1 underline" href={`/clients/${clientId}/onboarding`}>View onboarding</Link>}
      </p>
      {admin.data && <AuthorityControls client={clientId} assigned={!!pkg} revision={history.data[0]?.id ?? 0}
        paused={!!pkg?.paused_at} stopped={!!pkg?.stopped_at} brands={brands.data} checks={checks.data}
        accounts={accounts.data.map(a=>({id:a.id,platform:a.platform,name:a.display_name+" · "+a.publish_page_id}))} />}
      {!!history.data.length && <details>
        <summary className="cursor-pointer text-sm">Recent package changes</summary>
        <ol className="mt-2 space-y-2 text-sm">
          {history.data.map(h=><li key={h.id} className="border-l-2 pl-3">
            {new Date(h.happened_at).toLocaleString("en-US",{timeZone:"America/Chicago"})} CT · {members.data?.find(m=>m.id===h.actor)?.name ?? h.actor} · {h.action.replaceAll("_"," ")}
            <div className="text-muted-foreground">{h.reason}</div>
          </li>)}
        </ol>
      </details>}
    </section>
  );
}
