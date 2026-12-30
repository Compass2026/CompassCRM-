import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Badge } from "@/components/ui/badge";
import { clientStatusStyles } from "@/lib/labels";
import { ClientTabs } from "@/components/client-tabs";
import {getCurrentTeamRole} from "@/lib/team";
import { citationsEnabled } from "@/lib/citations-flag";

export default async function ClientLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ clientId: string }>;
}) {
  const { clientId } = await params;
  const supabase = await createClient();
  const [{ data: client }, { data: preview }, member] = await Promise.all([
    supabase
    .from("clients")
    .select("id, name, dba, status, service_scope, website_url")
    .eq("id", clientId)
    .single(),
    supabase.from("team_connect_crm_lite").select("client_id").eq("client_id", clientId).maybeSingle(),
    getCurrentTeamRole(supabase),
  ]);

  if (!client) notFound();
  if (client.service_scope === "internal") redirect("/connect-internal");

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <div className="game-hero game-client-hero space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/clients"
          className="game-action game-action-ghost text-xs uppercase tracking-wider"
        >
          &larr; All clients
        </Link>
        {preview && (
          <Link href={`/workspace-preview/${client.id}`} prefetch={false}
            className="game-action game-action-dark">
            View as client <span aria-hidden="true">→</span>
          </Link>
        )}
        </div>
        <div className="game-client-identity flex items-center gap-4">
          <span
            className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-royal-500 to-navy-800 text-lg font-bold text-white shadow-[0_6px_16px_-6px_rgba(11,22,42,0.55)]"
            aria-hidden="true"
          >
            {client.name.trim().charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
              <h1 className="break-words">{client.name}</h1>
              <Badge variant="outline" className={clientStatusStyles[client.status]}>
                {client.status}
              </Badge>
              {client.service_scope === "map_tracking" && (
                <Badge variant="outline" className="bg-blue-100 text-blue-900 border-blue-200" title="Map rankings only: no onboarding, content, reporting or billing services">
                  Map tracking only
                </Badge>
              )}
            </div>
            {(client.dba || client.website_url) && (
              <div className="game-client-metadata flex items-center gap-x-3 gap-y-1 flex-wrap text-sm">
                {client.dba && <span>dba {client.dba}</span>}
                {client.website_url && (
                  <a
                    href={client.website_url}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all hover:text-foreground hover:underline transition-colors"
                  >
                    {client.website_url.replace(/^https?:\/\//, "")}
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
        </div>
        <ClientTabs clientId={client.id} citations={citationsEnabled()} visibilityAudit={member?.role==="admin"&&["full","map_tracking"].includes(client.service_scope)} />
      </div>
      <div>{children}</div>
    </div>
  );
}
