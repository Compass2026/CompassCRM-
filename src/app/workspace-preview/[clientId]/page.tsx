import { WorkspaceShell } from "@/components/client-workspace/shell";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { connectArticles } from "@/lib/compass-connect";
import { marketingFeed } from "@/lib/connect-marketing";
import { loadInquiries, loadInquiry, loadConnectInquiries } from "@/lib/inquiries-data";
import { ClientWorkspace } from "@/components/client-workspace/workspace";
import { isUuid } from "@/lib/tasks";
import { unifiedConnectPresentation } from "@/lib/connect-presentation";

// Team-only review outside the agency navigation, sharing the portal shell.
// Explicit authorization here also protects future layout refactors.
export default async function WorkspacePreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ lead?: string }>;
}) {
  const { clientId } = await params;
  const { lead } = await searchParams;
  if (!isUuid(clientId) || (lead && !isUuid(lead))) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: member } = await supabase
    .from("team_members")
    .select("id")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (!member) notFound();
  const [{ data: client }, workspace] = await Promise.all([
    supabase.from("clients").select("id,name").eq("id", clientId).maybeSingle(),
    supabase.from("team_connect_crm_lite").select("*").eq("client_id", clientId).maybeSingle(),
  ]);
  if (!client) notFound();
  if (workspace.error) throw new Error("Could not verify workspace access");
  const articles = connectArticles(workspace.data?.connect_articles);
  if (workspace.data && !articles) throw new Error("Invalid workspace feed");
  const scope = { kind: "team", clientId } as const;
  const [list, count] = await Promise.all([
    articles ? loadConnectInquiries(supabase, clientId) : loadInquiries(supabase, scope, {}),
    articles ? null : supabase.from("inquiries").select("id", { count: "exact", head: true }).eq("client_id", clientId),
  ]);
  const selectedId = lead || (articles ? undefined : list.rows[0]?.id);
  const detail = selectedId
    ? await loadInquiry(supabase, scope, selectedId, !!articles)
    : null;
  if (lead && !detail?.inquiry) notFound();
  // One request-time snapshot is serialized to the client for stable date calculations.
  // eslint-disable-next-line react-hooks/purity -- This is an uncached async server render, not client render time.
  const renderedAt = Date.now();
  const basePath = `/workspace-preview/${clientId}`;
  return (
    <WorkspaceShell businessName={client.name} returnTo={`/clients/${clientId}`}>
      <ClientWorkspace
        clientId={clientId}
        businessName={client.name}
        rows={list.rows}
        now={renderedAt}
        total={count ? count.count : list.counts.all}
        articles={articles}
        unifiedPresentation={articles !== null && !!workspace.data?.client_id && unifiedConnectPresentation(workspace.data.client_id, process.env.COMPASS_CONNECT_UNIFIED_UI_CLIENT_ID)}
        marketing={articles ? marketingFeed(workspace.data?.connect_marketing, renderedAt) : null}
        selected={detail?.inquiry ?? null}
        notes={detail?.notes ?? []}
        events={detail?.events ?? []}
        basePath={basePath}
        openLead={!!lead}
        error={list.error || count?.error?.message}
        preview
      />
    </WorkspaceShell>
  );
}
