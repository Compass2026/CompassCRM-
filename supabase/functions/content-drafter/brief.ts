import { citationUrl } from "./links.ts";
import { TLDR_LABEL, TLDR_RULES } from "./tldr.ts";
import { workspaceGate } from "../post-drafter/workspace.ts";
// content-drafter: the governed brief for a blog draft (0067). Pure.
//
// Built from the same canonical Client Intelligence input as the post
// drafter (client_intelligence_input, 0047) and the same gate and claim
// rules (post-drafter/brief.ts eligibleClaims), plus what a long-form piece
// needs: the topic and keyword from the request, the internal pages it may
// link to (the client's own approved pages only), the standing CTA, and
// structure rules. The brief is the whole of what a draft may say.
import { assessIntelligence, normalizeIntent, type IntelligenceInput } from "../../../src/lib/client-intelligence.ts";
import { buildBrief, eligibleClaims } from "../post-drafter/brief.ts";
import { hostOf, normalizeUrl, stableJson } from "../post-drafter/rules.ts";
import type { BriefClaim, DrafterInput, Refusal } from "../post-drafter/types.ts";

export const CONTENT_DRAFTER_VERSION = "content-drafter-v2";

// Compass's blog rules (v1). The weekly blog has always been 700–1,100
// words; a long piece may run to 2,000.
export const BLOG_RULES = {
  min_words: 700,
  preferred_min_words: 800,
  preferred_max_words: 1400,
  max_words: 2000,
  meta_title_preferred_max: 60,
  meta_title_max: 70,
  meta_description_min: 70,
  meta_description_preferred_min: 120,
  meta_description_preferred_max: 160,
  meta_description_max: 170,
  slug_max: 80,
  h1_max: 120,
  min_sections: 3,
  min_claims: 1,
  max_claims: 4,
  keyword_max_exact_uses: 5,
  money_links_min: 3,
  money_links_preferred_max: 4,
  external_citations_min: 1,
} as const;

// What the TL;DR is, for every writer (the worker Routine, an operator, a
// teammate). Its rule lives in brief.tldr, not in `rules`: the publisher
// compares `rules` with each approved snapshot, and adding to them would
// mark every approval made before Oct 18 2026 as a changed foundation.
export const TLDR_GUIDANCE = [
  `Write draft.tldr: ${TLDR_RULES.tldr_min_sentences}–${TLDR_RULES.tldr_max_sentences} plain-language sentences (at most ${TLDR_RULES.tldr_max_chars} characters) that answer the article's main question and give its most useful takeaway.`,
  "Say only what the body supports: no new numbers, prices, savings, incentives, guarantees, credentials or places. If the takeaway rests on a cited source, name the source in words.",
  `Plain text only: no "${TLDR_LABEL}" label (the page adds it), no links, markup or line breaks, and not a copy of the title, H1 or meta description.`,
  "Keep it out of body_markdown. The page shows: title (H1), TL;DR, hero image, article, CTA.",
] as const;

// The draft row the request opened (0067), as the store reads it.
export type DraftRow = {
  id: string;
  client_id: string;
  plan_item_id: string | null;
  deliverable: string;
  status: string;
  topic: string;
  primary_keyword: string | null;
  keyword_id: string | null;
  search_intent: string | null;
  service_id: string | null;
  authority_opportunity_id: string | null;
  target_url: string | null;
  request_note: string | null;
};

// Other pages on the client's site the store found (published articles).
export type SitePage = { url: string; title: string };

export type LinkTarget = { url: string; label: string; kind: "service" | "page" | "article" | "home" };

export type BlogBrief = {
  version: typeof CONTENT_DRAFTER_VERSION;
  kind: "blog";
  as_of: string;
  client: { id: string; name: string; phone: string; website: string };
  gate: Record<string, string>;
  target: {
    draft_id: string;
    campaign_id: string;
    keyword_id: string;
    // The keyword's owner page (20261028170000): the article's required link.
    owner_page: { id: string | null; url: string; role: string; market: string | null } | null;
    topic: string;
    primary_keyword: string | null;
    search_intent: string;
    service: { id: string; name: string; page_url: string | null } | null;
    authority_opportunity_id: string | null;
    request_note: string | null;
  };
  allowed_facts: {
    crm: { business_name: string; phone: string; website: string; places: string[]; services: string[] };
    claims: BriefClaim[];
    recommended_claim_ids: string[];
    min_claims: number;
    max_claims: number;
  };
  excluded: { claims: { id: string; text: string; reason: string }[]; facts: { fact: string; reason: string }[];
    offerings?: { offering: string; phrases: string[] }[] };
  brand: {
    positioning: string | null;
    voice_tone: string | null;
    audience: string | null;
    tagline: string | null;
    words_we_use: string[];
    words_we_avoid: string[];
    ai_guidance: string | null;
    hard_rules: string[];
    standing_cta: string | null;
    differentiators: string[];
    differentiators_citable: false;
  };
  links: { site: string | null; required: LinkTarget[]; allowed: LinkTarget[];
    money_pages: LinkTarget[];
    // The money pages in the article's own service family (the target
    // service's segment, plus unsegmented services and the owner page). The
    // money-link minimum counts these only (Nov 20 2026).
    relevant_money_pages: LinkTarget[];
    external: { url: string; claim_ids: string[] }[];
    guidance: string[] };
  cta: { text: string | null; url: string | null };
  tldr: { label: typeof TLDR_LABEL; required: true; rules: typeof TLDR_RULES; guidance: readonly string[] };
  rules: typeof BLOG_RULES;
};

export type BlogBriefResult = { ok: true; brief: BlogBrief } | { ok: false; refusals: Refusal[] };

const filled = (s: string | null | undefined) => (s ?? "").trim().length > 0;

export function buildBlogBrief(input: DrafterInput, draft: DraftRow, sitePages: SitePage[] = []): BlogBriefResult {
  // Only the exact approved workspace version and service of this blog can
  // supply additional sources. Keep them out of the shared and social input.
  const scoped=input as DrafterInput & {
    workspace?: {id:string; version:number};
    blog_sources?: (DrafterInput["claims"][number] & {
      draft_id:string;client_id:string;service_id:string;workspace_id:string;workspace_version:number;
    })[];
  };
  const refs=scoped.blog_sources?.filter(x=>x.draft_id===draft.id && x.client_id===draft.client_id
    && x.service_id===draft.service_id && scoped.workspace && x.workspace_id===scoped.workspace.id
    && x.workspace_version===scoped.workspace.version && x.status==="sourced" && x.source?.startsWith("https://")
    && !input.claims.some(c=>c.id===x.id));
  if(refs?.length) input={...input,claims:[...input.claims,...refs]};
  const refusals: Refusal[] = [];
  const refuse = (code: string, message: string) => refusals.push({ code, message });

  if (draft.deliverable !== "blog") refuse("deliverable_unsupported", "The content drafter writes blogs in v1; web pages come next.");
  // Reuse the current search foundation: a live keyword, matching intent and
  // service, and one approved owner page, including equivalent keyword rows.
  // Purpose blog (20261028170000): the keyword's owner page must be one a new
  // article may support (no Home or brand-only article, no second article on
  // a keyword a published one already owns).
  const foundation = buildBrief(input, {
    channel: "google_business", postType: "standard", ctaType: null,
    keywordId: draft.keyword_id, serviceId: draft.service_id,
    intent: draft.search_intent ?? "",
  }, { purpose: "blog" });
  if (!foundation.ok) return foundation;
  const keyword = input.keywords.find((k) => k.id === draft.keyword_id)!;
  draft = { ...draft, primary_keyword: keyword.keyword,
    service_id: foundation.brief.target.service?.id ?? null,
    search_intent: foundation.brief.target.search_intent };
  const intent = normalizeIntent(draft.search_intent);
  if (!intent) refuse("intent_missing", "Set the search intent on the plan item before generating.");

  // ── The same per-draft gate as the post drafter ──
  const areas = assessIntelligence(input as unknown as IntelligenceInput);
  const area = (key: string) => areas.find((a) => a.key === key);
  const gate: Record<string, string> = workspaceGate(input);
  if (!input.board) refuse("brand_board_missing", "The client has no brand board. Start and approve one on the Foundation tab.");
  else if (input.board.status !== "approved") refuse("brand_board_not_approved", `Brand board v${input.board.version} is ${input.board.status}, not approved. Approve brand board v${input.board.version} on the Foundation tab.`);
  gate.brand_board = input.board?.status ?? "missing";
  if (!input.brand || !filled(input.brand.positioning) || !filled(input.brand.voice_tone)) {
    refuse("brand_voice_missing", "Positioning and voice must be written before drafting.");
  }
  for (const [key, label] of [["facts", "Business facts"], ["rules", "Content rules"]] as const) {
    const a = area(key);
    gate[key === "facts" ? "business_facts" : "content_rules"] = a?.status ?? "missing";
    if (a?.status !== "ready") refuse(`${key}_not_ready`, `${label} are not ready: ${(a?.gaps ?? []).join(" ") || "missing."}`);
  }

  // ── Owner page (the required link) and the related service ──
  const site = filled(input.client.website_url) ? input.client.website_url! : null;
  const siteHost = hostOf(site);
  const ownerPage = foundation.brief.target.owner_page;
  const pageUrl: string | null = ownerPage?.display_url ?? null;
  const service: DrafterInput["services"][number] | null = draft.service_id
    ? input.services.find((s) => s.id === draft.service_id) ?? null : null;
  gate.service = service ? "approved_related" : "none";
  gate.owner_page = ownerPage?.role ?? "none";

  // ── Claims: the post drafter's rule ──
  const { eligible, excluded } = eligibleClaims(input, service, pageUrl);
  if (intent && intent !== "navigational" && eligible.length === 0) {
    refuse("no_usable_claim", `A ${intent} article needs at least one relevant confirmed or sourced claim${service ? ` about ${service.name}` : ""}.`);
  }
  gate.usable_claims = String(eligible.length);

  // ── Links: the client's own approved pages, nothing else ──
  const allowed: LinkTarget[] = [];
  const add = (url: string | null | undefined, label: string, kind: LinkTarget["kind"]) => {
    const n = normalizeUrl(url);
    if (!n || !siteHost || hostOf(n) !== siteHost || allowed.some((l) => normalizeUrl(l.url) === n)) return;
    allowed.push({ url: url!, label, kind });
  };
  if (site) add(site, `${input.client.name} home page`, "home");
  for (const s of input.services) if (s.status === "approved") add(s.page_url, s.name, "service");
  for (const g of input.pageGroups) if (g.status === "approved") add(g.target_url, g.name, "page");
  for (const p of sitePages) add(p.url, p.title, "article");
  const required = pageUrl ? allowed.filter((l) => normalizeUrl(l.url) === normalizeUrl(pageUrl)) : [];
  // Relevant money pages (Nov 20 2026): a small site's other service family
  // (Commercial on a Residential article) is not a relevant destination, so
  // the money-link minimum never forces one. A service without a segment, or
  // an article without a segmented service, keeps every service page.
  const family = service?.segment?.trim().toLowerCase() || null;
  const relevantUrls = new Set(input.services
    .filter((s) => s.status === "approved" && (!family || !s.segment?.trim() || s.segment.trim().toLowerCase() === family))
    .map((s) => normalizeUrl(s.page_url)));
  if (pageUrl) relevantUrls.add(normalizeUrl(pageUrl));
  const moneyPages = allowed.filter((l) => l.kind === "service");

  const differentiators = (input.brand?.differentiators ?? "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
  // The same approved places as the post brief (active locations ∪ approved markets).
  const places = foundation.brief.allowed_facts.crm.places;
  const excludedFacts: BlogBrief["excluded"]["facts"] = [];
  if (filled(input.client.service_area)) {
    excludedFacts.push({ fact: `Service area text: "${input.client.service_area}"`, reason: "Only active locations are approved places; the free-text service area is not." });
  }
  if (filled(input.client.address_line1)) excludedFacts.push({ fact: "Street address", reason: "Never stated (hard rule)." });
  for (const d of differentiators) {
    if (!eligible.some((c) => c.text.toLowerCase() === d.toLowerCase())) {
      excludedFacts.push({ fact: `Differentiator: "${d}"`, reason: "Brand guidance, not evidence: stating it as fact needs its own usable claim." });
    }
  }

  if (refusals.length || !intent) return { ok: false, refusals };

  return {
    ok: true,
    brief: {
      version: CONTENT_DRAFTER_VERSION,
      kind: "blog",
      as_of: input.asOf,
      client: { id: input.client.id, name: input.client.name, phone: input.client.phone ?? "", website: site ?? "" },
      gate,
      target: {
        draft_id: draft.id,
        campaign_id: draft.plan_item_id ?? draft.id,
        keyword_id: keyword.id,
        owner_page: ownerPage ? { id: ownerPage.page_group_id, url: ownerPage.display_url, role: ownerPage.role, market: ownerPage.market } : null,
        topic: draft.topic,
        primary_keyword: draft.primary_keyword,
        search_intent: intent,
        service: service ? { id: service.id, name: service.name, page_url: service.page_url ?? null } : null,
        authority_opportunity_id: draft.authority_opportunity_id,
        request_note: draft.request_note,
      },
      allowed_facts: {
        crm: {
          business_name: input.client.name,
          phone: input.client.phone ?? "",
          website: site ?? "",
          places,
          services: input.services.filter((s) => s.status === "approved").map((s) => s.name),
        },
        claims: eligible,
        recommended_claim_ids: eligible.slice(0, BLOG_RULES.max_claims).map((c) => c.id),
        min_claims: intent === "navigational" ? 0 : BLOG_RULES.min_claims,
        max_claims: BLOG_RULES.max_claims,
      },
      excluded: { claims: excluded, facts: excludedFacts, offerings: foundation.brief.excluded.offerings ?? [] },
      brand: {
        positioning: input.brand?.positioning ?? null,
        voice_tone: input.brand?.voice_tone ?? null,
        audience: input.brand?.audience ?? null,
        tagline: input.brand?.tagline ?? null,
        words_we_use: input.brand?.words_we_use ?? [],
        words_we_avoid: input.brand?.words_we_avoid ?? [],
        ai_guidance: input.brand?.ai_guidance ?? null,
        hard_rules: (input.board?.hard_rules ?? []) as string[],
        standing_cta: input.board?.standing_cta ?? null,
        differentiators,
        differentiators_citable: false,
      },
      links: {
        site, required, allowed,
        money_pages: moneyPages,
        relevant_money_pages: moneyPages.filter((l) => relevantUrls.has(normalizeUrl(l.url))),
        external: [...new Set(eligible.map((c) => citationUrl(c.source)).filter((url): url is string => !!url && hostOf(url) !== siteHost))]
          .map((url) => ({ url, claim_ids: eligible.filter((c) => citationUrl(c.source) === url).map((c) => c.id) })),
        guidance: [
          "Use 3–4 distinct relevant money-page destinations in contextual body links, chosen from links.relevant_money_pages (the service pages in this article's service family). The separate CTA, repeats, fragments, home page and article links do not count.",
          "Keep the keyword owner page linked. Choose related services only; never introduce an unrelated service to fill a quota.",
          "If fewer than three relevant money pages are available, link the relevant ones and, where they genuinely help the reader, relevant pages from links.allowed (contact, service area, published articles); the review warning identifies the page gap. Never link another service family or invent URLs to reach a count.",
          "Include at least one external citation from links.external. Cite its eligible claim in claim_ids and state that claim in the article, with descriptive link text nearby.",
          "Use only the exact sourced external URL, not a homepage or an invented URL on the same domain. If none is available, source a relevant credible reference in CRM before drafting.",
        ],
      },
      cta: { text: input.board?.standing_cta ?? null, url: pageUrl ?? site },
      tldr: { label: TLDR_LABEL, required: true, rules: TLDR_RULES, guidance: TLDR_GUIDANCE },
      rules: BLOG_RULES,
    },
  };
}

export async function blogBriefHash(brief: BlogBrief): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableJson(brief)));
  return "sha256:" + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
