import { hasPortalReportingAccess } from "@/lib/portal-access";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadInquiries, loadInquiry, loadConnectInquiries } from "@/lib/inquiries-data";
import { marketingFeed } from "@/lib/connect-marketing";
import { connectArticles } from "@/lib/compass-connect";
import { ClientWorkspace } from "@/components/client-workspace/workspace";
import { InquiryList } from "@/components/inquiries/inquiry-views";
import { isInquiryStatus } from "@/lib/inquiries";
import { isUuid } from "@/lib/tasks";
import {candidateRpc,connectRehearsalEnabled,parseBaseline} from "@/lib/connect-rehearsal";
export default async function PortalInquiriesPage({
  searchParams,
}: {
  searchParams: Promise<{ lead?: string; q?: string; status?: string }>;
}) {
  const { lead, q = "", status } = await searchParams;
  if (lead && !isUuid(lead)) notFound();
  const supabase = await createClient();
  const [{ data: on }, { data: client }] = await Promise.all([
    supabase.from("portal_crm_lite").select("*").maybeSingle(),
    supabase.from("portal_client").select("name").maybeSingle(),
  ]);
  if (!on?.client_id || !client) notFound();
  const enhanced = !(await hasPortalReportingAccess(supabase)) || ("workspace_enabled" in on && on.workspace_enabled === true);
  const articles = connectArticles(on.connect_articles);
  const list = enhanced && articles ? await loadConnectInquiries(supabase) : await loadInquiries(
    supabase,
    { kind: "portal" },
    enhanced ? {} : { q, status },
  );
  if (!enhanced)
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <div>
          <h1 className="page-title kicker mb-1">Inquiries</h1>
          <p className="text-sm text-muted-foreground">
            Website inquiries, newest first. Mark each one contacted, then
            closed.
          </p>
        </div>
        <InquiryList
          basePath="/portal/inquiries"
          rows={list.rows}
          counts={list.counts}
          q={q}
          status={isInquiryStatus(status) ? status : null}
        />
      </div>
    );
  const selectedId = lead || (articles ? undefined : list.rows[0]?.id);
  const detail = selectedId
    ? await loadInquiry(supabase, { kind: "portal" }, selectedId, !!articles)
    : null;
  if (lead && !detail?.inquiry) notFound();
  // eslint-disable-next-line react-hooks/purity -- Request-time server snapshot.
  const now = Date.now();
  const baseline=connectRehearsalEnabled()&&articles?parseBaseline((await candidateRpc(supabase,"connect_baseline_read",{p_client:on.client_id})).data):null;
  return (
    <ClientWorkspace
      clientId={on.client_id}
      businessName={client.name || "Your business"}
      rows={list.rows}
      now={now}
      timeZone={baseline?.timeZone}
      total={list.counts.all}
      selected={detail?.inquiry ?? null}
      notes={detail?.notes ?? []}
      events={detail?.events ?? []}
      basePath="/portal/inquiries"
      openLead={!!lead}
      articles={articles}
      marketing={articles ? marketingFeed(on.connect_marketing,now) : null}
      error={list.error}
    />
  );
}
