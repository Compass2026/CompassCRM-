import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

// Team pages only. Keep financial agreements and fulfillment scope distinct.
export async function AuthorityServicePackage({
  clientId,
  onPlan = false,
}: {
  clientId: string;
  onPlan?: boolean;
}) {
  const db = await createClient();
  const [scope, client, review] = await Promise.all([
    db.from("client_authority_packages").select("*").eq("client_id", clientId).maybeSingle(),
    db.from("clients").select("service_scope").eq("id", clientId).maybeSingle(),
    db
      .from("client_onboarding_items")
      .select("status")
      .eq("client_id", clientId)
      .eq("item_key", "authority_package")
      .maybeSingle(),
  ]);
  if (scope.error || client.error || review.error || !client.data)
    return <p role="alert">Service package unavailable. Reload before confirming scope.</p>;
  const pkg = scope.data;
  if (!pkg || client.data.service_scope !== "full") return null;
  const status = pkg.paused_at
    ? "Paused"
    : pkg.source === "owner_directive"
      ? "Owner confirmed"
      : review.data?.status === "verified"
        ? "Scope verified"
        : "Review required";
  return (
    <section className="surface space-y-3 p-5 lg:col-span-2" data-authority-package={pkg.package_key}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Authority Engine service package</h3>
        <span className="rounded bg-muted px-2 py-1 text-xs font-medium">{status}</span>
      </div>
      <p className="text-sm">
        Each eligible site receives {pkg.facebook_stills} Facebook stills, {pkg.facebook_reels} Facebook
        Reels, {pkg.gbp_stills} Google Business Profile posts and {pkg.blogs} blogs per week, plus{" "}
        {pkg.monthly_refreshes} webpage refresh per month.
      </p>
      <p className="text-xs text-muted-foreground">
        Billing, delivery dates and publishing approvals are managed separately. Location limits and holds
        still apply.{" "}
        {onPlan && (
          <Link className="underline" href={`/clients/${clientId}/onboarding`}>
            View onboarding
          </Link>
        )}
      </p>
    </section>
  );
}
