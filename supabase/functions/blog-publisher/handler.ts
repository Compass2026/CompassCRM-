import { foundationRenderedHrefs, preparePublication, publicationPaths, type BlogRelease, type HeroBytes, type RepositoryRead } from "../content-drafter/publication.ts";
import { blockLines, FOUNDATION_ADAPTER, foundationDocumentTitle, markdownToBlocks } from "../content-drafter/foundation-blog.ts";
import { buildBlogBrief, type BlogBrief, type DraftRow } from "../content-drafter/brief.ts";
import { lintBlog } from "../content-drafter/lint.ts";
import { parseBlogDraft } from "../content-drafter/handler.ts";
import { stableJson } from "../post-drafter/rules.ts";
import type { DrafterInput } from "../post-drafter/types.ts";
type Json = Record<string, unknown>;
type Publication = { id: string; lease_token: string; release_hash: string; snapshot: BlogRelease & Json; scheduled_at: string; status: string; evidence?: Json; reconcile_reason?: string };
export type Deps = {
  authorized(req: Request): Promise<boolean>;
  claim(id: string): Promise<Publication>;
  resume(id: string): Promise<Publication>;
  authorize(id: string, token: string): Promise<void>;
  finish(id: string, token: string, status: string, evidence: Json, error?: string): Promise<void>;
  input(client: string, service: string | null): Promise<DrafterInput>;
  pages(client: string): Promise<{ url: string; title: string }[]>;
  sitePush(body: Json): Promise<Response>;
  fetchLive(url: string): Promise<Response>;
  /** The approved hero's bytes from the private brand-assets bucket. */
  heroImage?(storagePath: string): Promise<Uint8Array>;
  gazetteer?: Record<string, string[]>;
};
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
// The exact approved file or nothing: a re-uploaded or replaced asset blocks.
export async function loadHero(deps: Deps, r: BlogRelease): Promise<HeroBytes | undefined> {
  if (!r.hero) return undefined;
  if (!deps.heroImage) throw new Error("The approved hero image could not be loaded");
  const bytes = await deps.heroImage(r.hero.storage_path);
  if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== r.hero.content_hash) {
    throw new Error("The hero image file changed since approval. Review and approve the current version.");
  }
  return { base64: base64(bytes) };
}
// Visible text only: structured data (JSON-LD) and styles are not what a
// reader sees, so they neither satisfy nor duplicate the article checks.
const plain = (s: string) => s.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<\/(?:p|h[1-6]|li|div|article)>/gi," ").replace(/<[^>]*>/g,"").replace(/&(?:amp|#38);/g,"&").replace(/&(?:quot|#34);/g,'"')
  .replace(/&(?:apos|#39|#x27);/g,"'").replace(/&nbsp;/g," ").replace(/\s+/g," ").trim();
const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
// Foundation pages: exactly one <title>, equal to the approved meta title
// under the site's rule (" | <og:site_name>" only while the whole fits in 60
// characters); og:title and twitter:title, when present, say the same.
const metaContent = (html: string, key: string) => [...html.matchAll(/<meta\b[^>]*>/gi)]
  .map(([tag]) => tag).filter((tag) => (attr(tag, "property") ?? attr(tag, "name"))?.slice(2).find((v) => v !== undefined) === key)
  .map((tag) => { const c = attr(tag, "content"); return c ? plain(c[2] ?? c[3]) : null; });
function foundationTitlesMatch(html: string, metaTitle: string): boolean {
  const titles = [...html.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map((m) => plain(m[1]));
  if (titles.length !== 1 || !metaTitle?.trim()) return false;
  const siteName = metaContent(html, "og:site_name")[0] ?? null;
  const expected = foundationDocumentTitle(plain(metaTitle), siteName);
  if (titles[0] !== expected) return false;
  return ["og:title", "twitter:title"].every((key) => metaContent(html, key).every((v) => v === expected));
}
export function verifyLiveArticle(html: string, r: BlogRelease, hash: string, url: string, heroSrc: string | null = null): boolean {
  // The approved hero renders with its approved alt text (src may be absolute).
  if (r.hero) {
    if (!heroSrc) return false;
    const shown = [...html.matchAll(/<img\b[^>]*>/gi)].some(([tag]) => {
      const src = attr(tag, "src"); const alt = attr(tag, "alt");
      if (!src || !alt || plain(alt[2] ?? alt[3]) !== plain(r.hero!.alt)) return false;
      try {
        const rendered = new URL(src[2] ?? src[3], url);
        const expected = new URL(heroSrc, url);
        // Next.js deployment protection adds this cache-busting parameter to
        // static assets. It does not change the approved image identity.
        rendered.searchParams.delete("dpl");
        return rendered.href === expected.href;
      } catch { return false; }
    });
    if (!shown) return false;
  }
  if (!html.includes(`data-compass-release="${hash}"`) || !html.includes(`href="${url}"`)
      || /<meta[^>]+(?:name|http-equiv)=["'](?:robots|x-robots-tag)["'][^>]+noindex/i.test(html)) return false;
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "";
  if (plain(h1) !== r.h1) return false;
  if (r.destination?.content_adapter === FOUNDATION_ADAPTER && !foundationTitlesMatch(html, r.meta_title)) return false;
  const text = plain(html);
  // A Foundation site renders typed blocks, not Markdown: its expected lines
  // are the visible text of the converted blocks (plus the closing CTA), and
  // its links to its own host render root-relative. Every other adapter is
  // checked exactly as before.
  const foundation = r.destination?.content_adapter === FOUNDATION_ADAPTER;
  let lines: string[];
  if (foundation) {
    try { lines = blockLines(markdownToBlocks(r.body_markdown, r.destination.url)); } catch { return false; }
    if (r.cta?.text?.trim()) lines.push(r.cta.text.trim());
  } else {
    const prose = r.body_markdown.replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").replace(/[*_`#]/g,"");
    // Check every authored nonempty line, not just a title that might also occur
    // on a 404, old article or listing page.
    lines = prose.split(/\n+/).map((s)=>s.replace(/^\s*(?:-|\d+\.)\s+/,"").trim()).filter(Boolean);
  }
  if (!lines.every((s)=>text.includes(plain(s)))) return false;
  // The approved TL;DR shows once, labelled, after the H1 and before the article
  // (and before the hero image when there is one).
  if (r.tldr?.trim()) {
    const summary = plain(r.tldr);
    const at = text.indexOf(summary);
    if (at < 0 || text.indexOf(summary, at + 1) >= 0) return false;
    if (!/TL;DR/i.test(text.slice(Math.max(0, at - 24), at))) return false;
    if (lines.length && at > text.indexOf(plain(lines[0]))) return false;
    if (r.hero && heroSrc) {
      const label = html.search(/TL;DR/i);
      const img = [...html.matchAll(/<img\b[^>]*>/gi)].find(([tag]) => tag.includes(heroSrc))?.index ?? -1;
      if (label < 0 || (img >= 0 && img < label)) return false;
    }
  }
  let hrefs: string[];
  if (foundation) {
    try { hrefs = foundationRenderedHrefs(r); } catch { return false; }
  } else {
    const bodyUrls = [...r.body_markdown.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)].map((m) => m[1]);
    hrefs = [...r.internal_links.map((l) => l.url), ...bodyUrls];
  }
  return hrefs.every((url)=>html.includes(`href="${url.replaceAll("&","&amp;")}"`));
}
export function createBlogPublisher(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return Response.json({error:"POST only"},{status:405});
    if (!await deps.authorized(req)) return Response.json({error:"forbidden"},{status:403});
    const body = await req.json().catch(()=>null);
    if (!/^[0-9a-f-]{36}$/i.test(body?.publication_id ?? "")) return Response.json({error:"publication_id required"},{status:400});
    const reconciling = body.reconcile === true;
    let p: Publication;
    try { p = reconciling ? await deps.resume(body.publication_id) : await deps.claim(body.publication_id); }
    catch (error) { return Response.json({error:String(error)},{status:409}); }
    if (p.status !== "publishing" || !p.lease_token) return Response.json(p);
    let externalWriteStarted = false;
    let evidence: Json = reconciling ? {...(p.evidence ?? {})} : {};
    try {
      const r = p.snapshot;
      if (reconciling) {
        // Reconciliation is a read-and-verify operation first. The exact
        // approved release may already be publicly deployed even if today's
        // brand/keyword inputs changed after its initial authorized write.
        // Recording that historical fact is not permission for a new write.
        const inspect = await deps.sitePush({client_id:r.client_id,site_id:r.destination.site_id,read:true,paths:publicationPaths(r)});
        if (!inspect.ok) throw new Error("Could not inspect the approved repository");
        const repository = await inspect.json() as RepositoryRead;
        const date = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(p.scheduled_at));
        const prepared = preparePublication(r,p.release_hash,repository,date,await loadHero(deps,r));
        if (prepared.already_present) {
          const prior = p.evidence ?? {};
          const vercel = ((prior.transport as Json | undefined)?.vercel ?? {}) as Json;
          const deploymentUrl = String(vercel.deployment_url ?? r.destination.url);
          const sha = String(prior.commit_sha ?? repository.head);
          if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("Commit provenance cannot be established");
          const inspectDeployment = await deps.sitePush({client_id:r.client_id,site_id:r.destination.site_id,deployment_status:deploymentUrl});
          if (!inspectDeployment.ok) throw new Error("Production deployment inspection is unavailable");
          const deployment = await inspectDeployment.json() as Json;
          if (deployment.ready_state !== "READY" || deployment.target !== "production") {
            throw new Error("Production deployment is not READY");
          }
          const live = await deps.fetchLive(prepared.url);
          if (!live.ok || /noindex/i.test(live.headers.get("x-robots-tag") ?? "")
              || !verifyLiveArticle(await live.text(),r,p.release_hash,prepared.url,prepared.hero_src)) {
            throw new Error("Exact approved article not yet verified on the public domain");
          }
          await deps.authorize(p.id,p.lease_token);
          evidence = {...evidence,commit_sha:sha,url:prepared.url,
            deployment_state:"READY",deployment_target:"production",live_verified:true,
            reconciliation:{mode:"verified_existing_release",deployment_id:deployment.deployment_id ?? null}};
          await deps.finish(p.id,p.lease_token,"published",evidence);
          return Response.json({status:"published",url:prepared.url,commit_sha:sha,reconciled:true});
        }
        if (p.reconcile_reason === "verify existing release only") {
          throw new Error("Missing-commit receipt requires manual review; do not create a new publication");
        }
      }
      const input = await deps.input(r.client_id, (r as BlogRelease & {service_id?: string}).service_id ?? null);
      // The immutable approval snapshot uses draft_id and stores the author's
      // request note inside the approved brief, not as a top-level field.
      // Rebuild with that same reviewed identity before comparing foundations.
      // Never substitute today's note or skip validation of actual brand changes.
      const approvedNote = (r.brief as { target?: { request_note?: string | null } } | undefined)?.target?.request_note ?? null;
      const brief = buildBlogBrief(input, {
        ...r, id:r.draft_id, request_note:approvedNote, deliverable:"blog",status:"approved",
      } as unknown as DraftRow,await deps.pages(r.client_id));
      if (!brief.ok) throw new Error(brief.refusals.map((x)=>x.message).join(" "));
      const foundation = (b: Record<string, unknown>) => stableJson({
        client:b.client, target:b.target, brand:b.brand, gate:b.gate, cta:b.cta, rules:b.rules,
      });
      if (!r.brief || foundation(r.brief as Json) !== foundation(brief.brief as unknown as Json)) {
        throw new Error("Keyword, brand or campaign foundation changed since review. Regenerate and review before publishing.");
      }
      const parsed = parseBlogDraft({...r,claim_ids:(r.claims as {id:string}[]).map((c)=>c.id)});
      if (typeof parsed === "string") throw new Error(parsed);
      // The TL;DR rule binds only releases reviewed under it (Oct 18 2026); an
      // article approved before then is not retroactively invalidated.
      const reviewedTldr = (r.brief as { tldr?: BlogBrief["tldr"] } | undefined)?.tldr;
      const lintBrief = { ...brief.brief, tldr: reviewedTldr } as BlogBrief;
      const lint = lintBlog(lintBrief,parsed,{gazetteer:(input.client.state && deps.gazetteer?.[input.client.state]) || []});
      if (!lint.ok) throw new Error(lint.problems.map((x)=>x.message).join(" "));
      evidence = {...evidence,lint};
      const readRes = await deps.sitePush({client_id:r.client_id,site_id:r.destination.site_id,read:true,paths:publicationPaths(r)});
      if (!readRes.ok) throw new Error("Could not read the approved website repository");
      const read = await readRes.json() as RepositoryRead;
      const date = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(p.scheduled_at));
      const delivery = preparePublication(r,p.release_hash,read,date,await loadHero(deps,r));
      if (delivery.already_present) throw new Error("Approved release exists; reconcile the verified live page without writing another commit.");
      await deps.authorize(p.id,p.lease_token);
      externalWriteStarted = true;
      const pushRes = await deps.sitePush({client_id:r.client_id,site_id:r.destination.site_id,repo:r.destination.repo_url.replace("https://github.com/",""),
        branch:r.destination.branch,expected_head:delivery.expected_head,files:delivery.files,
        message:`Publish approved blog ${r.slug} [${p.id}]`});
      const pushed = await pushRes.json();
      const sha = /\/commit\/([0-9a-f]{40})$/.exec(pushed.commit_url ?? "")?.[1];
      evidence = {...evidence,commit_sha:sha,url:delivery.url,transport:pushed,
        deployment_state:pushed.vercel?.ready_state,deployment_target:pushed.vercel?.target};
      if (!pushRes.ok || !sha || pushed.vercel?.ready_state !== "READY" || pushed.vercel?.target !== "production") {
        throw new Error("Website commit or deployment is not confirmed. Reconcile before retrying.");
      }
      const live = await deps.fetchLive(delivery.url);
      if (!live.ok || /noindex/i.test(live.headers.get("x-robots-tag") ?? "")
          || !verifyLiveArticle(await live.text(),r,p.release_hash,delivery.url,delivery.hero_src)) throw new Error("Production deployment exists; the complete live article is not yet verified.");
      evidence.live_verified = true;
      await deps.finish(p.id,p.lease_token,"published",evidence);
      return Response.json({status:"published",url:delivery.url,commit_sha:sha});
    } catch (error) {
      // An uncertain release is never retried blindly. On reconciliation,
      // preserve its previous commit/transport receipt so the next read can
      // distinguish a completed write from a rejected fast-forward update.
      const status = externalWriteStarted || reconciling ? "uncertain" : "blocked";
      const message = error instanceof Error ? error.message : String(error);
      if (reconciling) evidence = {...evidence,reconciliation_error:message};
      const recordedError = reconciling
        ? "Website commit or deployment is not confirmed. Reconcile before retrying."
        : message;
      await deps.finish(p.id,p.lease_token,status,evidence,recordedError);
      return Response.json({status,error:message},{status:409});
    }
  };
}
