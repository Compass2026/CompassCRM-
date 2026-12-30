import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/tasks";
import { platformLabels, isPlatform } from "@/lib/social-posts";
import {
  DELIVERABLES,
  deliverableLabels,
  isPurpose,
  OPPORTUNITY_DELIVERABLE,
  parseWeek,
  purposeLabels,
  addDays,
  standardWeekTargets,
  summarize,
  type Deliverable,
} from "@/lib/content-planner";
import { PlanStatusBadge, SlotStrip, WeekNav } from "@/components/planner/planner-bits";
import {
  AddPlanItemForm,
  DeletePlanItemButton,
  EditPlanItemForm,
  HoldForm,
  LinkOutputForm,
  NotDeliveredForm,
  PlanFromAuthorityForm,
  UnlinkOutputButton,
} from "@/components/planner/plan-forms";
import { GenerateDraftForm } from "@/components/drafts/draft-forms";
import { draftStatusLabels, isDraftStatus } from "@/lib/content-drafts";
import { getDeliveryTargets, monthOf, remainingFor, type DeliveryKey } from "@/lib/delivery-standard";
import { DeliveryStandardCard } from "@/components/planner/delivery-standard-card";

export const dynamic = "force-dynamic";

// The client's week of content (0065): what is planned per slot, why, and
// where each piece stands. Every read is the teammate's own (is_team()).
export default async function PlannerPage({ params, searchParams }: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ week?: string }>;
}) {
  const { clientId } = await params;
  if (!isUuid(clientId)) notFound();
  const week = parseWeek((await searchParams).week);
  const supabase = await createClient();
  // A week that crosses a month shows both months: each item counts in the
  // month of its own date.
  const months = [...new Set([monthOf(week), monthOf(addDays(week, 6))])];

  const [deliveries, standardQ, clientQ, boardQ, linkedQ, servicesQ, keywordsQ, postsQ, blogsQ, oppsQ, brandsQ, locationsQ] = await Promise.all([
    Promise.all(months.map((m) => getDeliveryTargets(supabase, clientId, m))),
    supabase.from("content_plan_items").select("id, deliverable, standard_key, brand_workspace_id, planned_date, gbp_location_id").eq("client_id", clientId).eq("week_start", week),
    supabase.from("clients").select("id, name, status").eq("id", clientId).maybeSingle(),
    supabase.from("content_plan_board").select("*").eq("client_id", clientId).eq("week_start", week)
      .order("planned_date", { ascending: true, nullsFirst: false }).order("created_at"),
    supabase.from("content_plan_items").select("social_post_id, content_post_id, authority_opportunity_id, week_start").eq("client_id", clientId),
    supabase.from("services").select("id, name").eq("client_id", clientId).eq("status", "approved").order("sort_order"),
    supabase.from("keywords").select("id, keyword").eq("client_id", clientId).eq("is_tracked", true).order("keyword"),
    supabase.from("social_posts").select("id, platform, review_status, copy, created_at, social_account_id").eq("client_id", clientId)
      .order("created_at", { ascending: false }).limit(60),
    supabase.from("content_posts").select("id, title, status").eq("client_id", clientId).eq("origin", "compass").order("title"),
    supabase.from("authority_opportunity_state")
      .select("id, content_type, topic, intent, section, action, effective_status, target_path")
      .eq("client_id", clientId).eq("present", true).in("effective_status", ["open", "in_progress"])
      .in("content_type", Object.keys(OPPORTUNITY_DELIVERABLE)).in("section", ["fix_now", "ready"]),
    supabase.from("client_brand_workspaces").select("id,name,slug,service_ids").eq("client_id",clientId),
    // Bound Business Profile locations: with several, each GBP slot names one.
    supabase.from("social_accounts").select("id, display_name, external_account_id").eq("client_id", clientId)
      .eq("platform", "google_business").not("publish_provider", "is", null).order("display_name"),
  ]);
  const locations = (locationsQ.data ?? []).map((l) => ({ id: l.id, label: l.display_name ?? l.external_account_id ?? l.id }));
  const locationOf = new Map((standardQ.data ?? []).map((r) => [r.id, r.gbp_location_id ?? null]));
  const client = clientQ.data;
  if (!client) notFound();
  const failure = boardQ.error ?? linkedQ.error ?? brandsQ.error ?? standardQ.error;
  if (failure) {
    return <p className="surface p-4 text-sm text-red-700">The planner could not be read: {failure.message}</p>;
  }

  // View rows are typed nullable; the columns below are not null in the table.
  const items = (boardQ.data ?? []).flatMap((r) =>
    r.id && r.deliverable && r.topic && r.purpose ? [{ ...r, id: r.id, deliverable: r.deliverable, topic: r.topic, purpose: r.purpose }] : []);
  const delivery = deliveries.map((d, i) => ({ month: months[i], error: d.error, client: d.clients[0] ?? null }));
  // On the standard for this week's month(s): the week is measured against
  // its share of the monthly plan, social is Facebook only, a web page slot
  // is a refresh, and "plan more" offers the month's remaining room.
  const onStandard = delivery.some((d) => d.client);
  const standardRows = standardQ.data ?? [];
  const summaries = summarize(items, onStandard ? standardWeekTargets(standardRows) : undefined);
  const slotBrand = new Map(standardRows.map((r) => [r.id, r.brand_workspace_id]));
  const keyFor: Record<Deliverable, DeliveryKey> = { blog: "blog_posts", social: "facebook_posts", gbp: "gbp_posts", web_page: "page_refreshes" };
  // The month of the week's Monday, or the later month once the earlier is full.
  const roomFor = (d: Deliverable) => Math.max(...delivery.map((x) => remainingFor(x.client, keyFor[d])), 0);
  const linkedPosts = new Set((linkedQ.data ?? []).flatMap((r) => (r.social_post_id ? [r.social_post_id] : [])));
  const linkedBlogs = new Set((linkedQ.data ?? []).flatMap((r) => (r.content_post_id ? [r.content_post_id] : [])));
  const plannedOpps = new Set((linkedQ.data ?? []).flatMap((r) => (r.authority_opportunity_id && r.week_start === week ? [r.authority_opportunity_id] : [])));
  const services = (servicesQ.data ?? []).map((s) => ({ id: s.id, label: s.name }));
  const keywords = (keywordsQ.data ?? []).map((k) => ({ id: k.id, label: k.keyword }));
  const brandByService = new Map((brandsQ.data??[]).flatMap(b=>b.service_ids.map(id=>[id,b] as const)));
  const serviceName = new Map((servicesQ.data ?? []).map((s) => [s.id, s.name]));
  const keywordName = new Map((keywordsQ.data ?? []).map((k) => [k.id, k.keyword]));
  const posts = postsQ.data ?? [];
  const postById = new Map(posts.map((p) => [p.id, p]));
  const blogById = new Map((blogsQ.data ?? []).map((b) => [b.id, b]));
  const opportunities = (oppsQ.data ?? [])
    .flatMap((o) => (o.id && o.topic && o.content_type && !plannedOpps.has(o.id) ? [{ ...o, id: o.id, topic: o.topic, content_type: o.content_type }] : []))
    .sort((a, b) => (a.section === b.section ? a.topic.localeCompare(b.topic) : a.section === "fix_now" ? -1 : 1));
  const base = `/clients/${clientId}`;
  const excerpt = (s: string | null) => ((s ?? "").length > 60 ? `${(s ?? "").slice(0, 60)}…` : s ?? "");

  return (
    <div className="space-y-6" data-planner>
      <div className="game-heading-panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-base font-semibold">Content plan</h1>
          <Link href={`/production?week=${week}`} className="text-xs underline underline-offset-2">All clients this week</Link>
        </div>
        <WeekNav basePath={`${base}/planner`} week={week} />
        {onStandard ? (
          <p className="text-xs text-muted-foreground" data-planner-standard>
            This client is on the monthly delivery standard: each week shows its share of the month&apos;s plan, and the cards
            below count the whole month. Social is Facebook only; a web page slot is a refresh of an existing page. Counts show
            approved or delivered pieces against the week&apos;s planned slots.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            The weekly target is 2 Social, 2 Business Profile, 2 Blogs and 1 Web page. It is a cadence, not a quota: leave a
            slot empty rather than fill it with weak work. Counts show approved or delivered pieces against the target.
          </p>
        )}
      </div>

      {delivery.map((d) => (
        <DeliveryStandardCard key={d.month} clientId={clientId} month={d.month} delivery={d.client} error={d.error} canPlan />
      ))}

      <SlotStrip summaries={summaries} />

      {DELIVERABLES.map((d: Deliverable) => {
        const mine = items.filter((i) => i.deliverable === d);
        return (
          <section key={d} className="surface space-y-3 p-4" data-planner-section={d}>
            <h2 className="text-sm font-semibold">
              {onStandard && d === "web_page" ? "Page refresh" : onStandard && d === "social" ? "Social (Facebook)" : deliverableLabels[d].label}{" "}
              <span className="font-normal text-muted-foreground">· {summaries[d].done}/{summaries[d].target} ready</span>
            </h2>
            {mine.length === 0 && <p className="text-sm text-muted-foreground">Nothing planned yet.</p>}
            <ul className="space-y-3">
              {mine.map((i) => {
                const post = i.social_post_id ? postById.get(i.social_post_id) : null;
                const blog = i.content_post_id ? blogById.get(i.content_post_id) : null;
                const outputs = i.social_post_id || i.content_post_id ? [] : d === "blog"
                  ? (blogsQ.data ?? []).filter((b) => !linkedBlogs.has(b.id)).map((b) => ({ id: `blog:${b.id}`, label: `${b.title} (${b.status})` }))
                  : d === "social" || d === "gbp"
                    ? posts.filter((p) => p.platform === i.channel && !linkedPosts.has(p.id)
                        // A located GBP slot takes only that location's posts.
                        && (d !== "gbp" || !locationOf.get(i.id) || p.social_account_id === locationOf.get(i.id)))
                        .map((p) => ({ id: `post:${p.id}`, label: `${p.review_status}: ${excerpt(p.copy)}` }))
                    : [];
                return (
                  <li key={i.id} className="space-y-2 rounded-md border p-3" data-plan-item={i.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <PlanStatusBadge status={i.status} />
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{i.topic}</span>
                      <span className="text-xs text-muted-foreground">
                        {isPurpose(i.purpose) ? purposeLabels[i.purpose] : i.purpose}
                        {i.channel && i.deliverable === "social" && isPlatform(i.channel) ? ` · ${platformLabels[i.channel].label}` : ""}
                        {i.planned_date ? ` · ${i.planned_date}` : ""}
                      </span>
                    </div>
                    <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-y-0.5 text-xs [&>dd]:[overflow-wrap:anywhere]">
                      {d === "gbp" && locations.length > 1 && (<><dt className="text-muted-foreground">Location</dt><dd data-plan-location>{locations.find((l) => l.id === locationOf.get(i.id))?.label ?? "Not chosen yet"}</dd></>)}
                      {i.search_intent && (<><dt className="text-muted-foreground">Intent</dt><dd>{i.search_intent}</dd></>)}
                      {!!brandsQ.data?.length && <><dt className="text-muted-foreground">Brand</dt><dd>{i.service_id&&brandByService.has(i.service_id)?<Link className="underline" href={`${base}/brand?brand=${brandByService.get(i.service_id)!.slug}`}>{brandByService.get(i.service_id)!.name}</Link>:slotBrand.get(i.id)?`${brandsQ.data!.find(b=>b.id===slotBrand.get(i.id))?.name ?? 'Brand'} (choose its service)`:'Assign a brand service'}</dd></>}
                      {i.service_id && (<><dt className="text-muted-foreground">Service</dt><dd>{serviceName.get(i.service_id) ?? "—"}</dd></>)}
                      {i.keyword_id && (<><dt className="text-muted-foreground">Keyword</dt><dd>{keywordName.get(i.keyword_id) ?? "—"}</dd></>)}
                      {i.target_url && (<><dt className="text-muted-foreground">Destination</dt><dd>{i.target_url}</dd></>)}
                      {i.authority_opportunity_id && (<><dt className="text-muted-foreground">Authority</dt><dd><Link href={`${base}/authority`} className="underline">opportunity</Link></dd></>)}
                      {post && (<><dt className="text-muted-foreground">Draft</dt><dd><Link href={`${base}/social/${post.id}`} className="underline">{excerpt(post.copy)}</Link> ({post.review_status})</dd></>)}
                      {blog && (<><dt className="text-muted-foreground">Blog</dt><dd><Link href={`${base}/content`} className="underline">{blog.title}</Link> ({blog.status})</dd></>)}
                      {i.output_url && (<><dt className="text-muted-foreground">Delivered at</dt><dd><a href={i.output_url} className="underline" target="_blank" rel="noreferrer">{i.output_url}</a></dd></>)}
                      {i.hold_reason && (<><dt className="text-muted-foreground">{i.status === "not_delivered" ? "Decision" : i.hold === "blocked" ? "Waiting on" : "Note"}</dt><dd>{i.hold_reason}</dd></>)}
                      {i.notes && (<><dt className="text-muted-foreground">Notes</dt><dd>{i.notes}</dd></>)}
                    </dl>
                    {onStandard && d === "web_page" && (
                      <p className="text-xs text-muted-foreground" data-refresh-note>
                        A refresh updates an existing page on the site; new pages are not part of the standard. It counts as done
                        on the monthly card only once its live check is recorded (URL, commit, check time, HTTP 200).
                        {i.hold === "delivered" ? " Marked delivered here, it still counts as planned until that check is recorded." : " Marking it delivered here does not count it."}
                      </p>
                    )}
                    {d === "blog" && i.draft_id && (
                      <p className="text-sm" data-plan-draft>
                        <Link href={`${base}/drafts/${i.draft_id}`} className="font-medium underline">Open the draft</Link>
                        <span className="text-xs text-muted-foreground">
                          {" "}({isDraftStatus(i.draft_status) ? draftStatusLabels[i.draft_status].label.toLowerCase() : i.draft_status})
                        </span>
                      </p>
                    )}
                    {d === "blog" && !i.draft_id && !blog && i.status === "ready_to_generate" && (
                      <GenerateDraftForm clientId={clientId} planItemId={i.id} />
                    )}
                    {i.status === "ready_to_generate" && !post && !blog && d !== "blog" && (
                      <p className="text-xs text-muted-foreground" data-next-step>
                        {d === "gbp" && i.authority_opportunity_id
                          ? <>Next: <Link href={`${base}/authority`} className="underline">Draft with AI</Link> on the Authority tab, then link the draft here.</>
                          : d === "social" || d === "gbp"
                            ? <>Next: <Link href={`${base}/social?view=new`} className="underline">write the post</Link>, then link it here.</>
                            : onStandard
                              ? "Next: refresh the existing page (see below)."
                              : "Next: draft the page, then mark it delivered with its link."}
                      </p>
                    )}
                    {i.status === "not_delivered" ? (
                      <p className="text-xs text-muted-foreground" data-not-delivered>
                        Closed as not delivered by decision: kept as history, neither delivered nor pending, never drafted again.
                      </p>
                    ) : (<>
                    <div className="flex flex-wrap items-start gap-2">
                      <LinkOutputForm clientId={clientId} itemId={i.id} outputs={outputs} />
                      {(i.social_post_id || i.content_post_id) && <UnlinkOutputButton clientId={clientId} itemId={i.id} />}
                      {!i.social_post_id && !i.content_post_id && <DeletePlanItemButton clientId={clientId} itemId={i.id} />}
                    </div>
                    <HoldForm clientId={clientId} itemId={i.id} hold={i.hold} />
                    {!i.social_post_id && !i.content_post_id && !i.draft_id && i.hold !== "delivered" && (
                      <NotDeliveredForm clientId={clientId} planItemId={i.id} />
                    )}
                    <EditPlanItemForm clientId={clientId} week={week} services={services} keywords={keywords} locations={locations}
                      item={{ id: i.id, deliverable: i.deliverable, purpose: i.purpose, topic: i.topic, search_intent: i.search_intent,
                              service_id: i.service_id, keyword_id: i.keyword_id, target_url: i.target_url, planned_date: i.planned_date, notes: i.notes,
                              gbp_location_id: locationOf.get(i.id) ?? null }} />
                    </>)}
                  </li>
                );
              })}
            </ul>
            <AddPlanItemForm clientId={clientId} week={week} deliverable={d} services={services} keywords={keywords} locations={locations}
              remaining={onStandard ? roomFor(d) : summaries[d].unplanned} standard={onStandard} />
          </section>
        );
      })}

      <section className="surface space-y-3 p-4" data-planner-authority>
        <h2 className="text-sm font-semibold">From Authority</h2>
        <p className="text-xs text-muted-foreground">
          Ready opportunities that fit a weekly slot (Business Profile posts, blogs and pages). Planning one keeps its
          opportunity, topic, intent, service and target page.
        </p>
        {opportunities.length === 0 ? (
          <p className="text-sm text-muted-foreground">No ready Authority opportunity is waiting to be planned this week.</p>
        ) : (
          <ul className="space-y-2">
            {opportunities.slice(0, 15).map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 text-sm" data-opportunity={o.id}>
                <span className="rounded bg-muted px-1.5 text-[10px] uppercase tracking-wide">{deliverableLabels[OPPORTUNITY_DELIVERABLE[o.content_type]].short}</span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {o.topic}
                  <span className="text-xs text-muted-foreground"> · {o.content_type.replace(/_/g, " ")}{o.intent ? ` · ${o.intent}` : ""}{o.section === "fix_now" ? " · fix now" : ""}</span>
                </span>
                <PlanFromAuthorityForm clientId={clientId} week={week} opportunityId={o.id} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
