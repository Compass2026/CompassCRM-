import {duePages, flagPost} from "./store.ts";
// post-publisher — publishes approved, scheduled Business Profile posts
// (0045 / 0046). One governed path for the 5-minute tick and for a person's
// "Publish now": preflight → claim (0045 re-checks the approval fingerprint
// and grounding) → build from the approved snapshot → check Google before any
// re-send → send → record. Every outcome, including a preflight block, is a
// publisher_runs row; blocks that need a person open one TOM task, and the
// publisher closes that task itself once it verifies the problem is gone.
//
// Duplicates: a post is recorded published only from a create answer that
// names the LocalPost, or from exactly one safe match on the profile. A 2xx
// without a name is "uncertain" and is checked against the profile; when the
// check cannot find exactly one safe match the post is not re-sent and not
// recorded — it is "ambiguous" and a person looks (publisher_check_post).
//
// Callers: the cron tick (x-cron-secret), or a signed-in team member with
// { mode: "now", post_id } (the app's Publish now). Nothing else is accepted,
// and no caller can hand it text to publish: it only ever reads the post's
// approved_snapshot.
//
// Also, every tick: a non-Business-Profile post whose scheduled time has come
// gets a TOM "post this by hand" task, and the task closes itself once the
// post is marked published, unscheduled or moved later. Reminders are cycles:
// the same post scheduled again gets a new one.
//
// Facebook through Zernio (Zernio Social Publisher v1, facebook-path.ts): a
// Facebook post whose client is piloted and whose Page has an enabled,
// verified Zernio binding is published by this function instead of getting a
// reminder, under the same switch, pilot list and 0045 claim. Read-only modes
// for people and the operator: preflight (no writes anywhere),
// zernio_accounts (what the publish key sees) and zernio_bind (the explicit
// binding, re-verified; never enables publishing).
//
// Business Profile through Zernio (gbp-path.ts): a Business Profile post goes
// to exactly one publisher. When its approved snapshot names a location, or
// its client has a Zernio location, it is published through Zernio under the
// same switch, pilot list and claim — and refused there, never sent directly
// to Google, when anything is missing. Every other Business Profile post takes
// the direct Google path below, unchanged. Modes zernio_gbp_accounts (read
// only) and zernio_gbp_bind (the explicit location binding; never enables).

import {
  buildLocalPost,
  channelProblems,
  createdPostName,
  expectedLocalPost,
  isTransient,
  MAX_ATTEMPTS,
  MAX_POSTS_PER_TICK,
  nextRetryAt,
  reconcileAttempt,
  SIGNED_URL_SECONDS,
  STUCK_AFTER_MINUTES,
  type Snapshot,
} from "./channel.ts";
import { createFacebookPath } from "./facebook-path.ts";
import { createGbpPath } from "./gbp-path.ts";
import { googleClient, googleMessage, refreshToken, type Location } from "./google.ts";
import type { PostRow, RunRow, Store } from "./store.ts";

type Fetch = typeof fetch;
export type Deps = { store: Store; fetch: Fetch; now?: () => Date; googleTimeoutMs?: number };
type Mode = "tick" | "now";
export type TickReport = {
  mode: Mode;
  enabled: boolean;
  results: { post_id: string; outcome: string; detail?: string | null }[];
  resolved: string[]; // task ids the publisher closed after verifying the fix
};

// Tasks about one post; closed when that post publishes or reconciles.
const POST_TASK_KEYS = ["publisher_fix_post", "publisher_failed", "publisher_check_post"];

const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", x: "X", tiktok: "TikTok",
};

export function createPostPublisher(deps: Deps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());

  async function tick(opts: { mode: Mode; postId?: string }): Promise<TickReport> {
    const at = now();
    const report: TickReport = { mode: opts.mode, enabled: false, results: [], resolved: [] };
    const note = (post_id: string, outcome: string, detail?: string | null) => report.results.push({ post_id, outcome, detail });

    const run = async (r: RunRow) => {
      await store.insertRun(r);
      note(r.post_id, r.outcome, r.detail ?? null);
    };
    // A block the post is already sitting on is not logged again every tick.
    const blockOnce = async (p: PostRow, mode: RunRow["mode"], detail: string, task_id: string | null = null, transport: RunRow["transport"] = "google") => {
      const last = await store.latestRun(p.id);
      if (last?.outcome === "blocked" && last.detail === detail) { note(p.id, "blocked", detail); return; }
      await run({ post_id: p.id, client_id: p.client_id, mode, outcome: "blocked", detail, task_id, transport });
    };
    const postLink = (p: PostRow) => `/clients/${p.client_id}/social/${p.id}`;

    const settings = await store.settings();
    const zctx = {
      store, fetch: deps.fetch, at, settings, note,
      run: (r: RunRow) => run(r),
      resolve: (f: { keys: string[]; client_id?: string; post_id?: string }, why: string) => resolve(f, why),
    };
    const fb = createFacebookPath(zctx);
    const gbp = createGbpPath(zctx);
    // Business Profile posts on the direct Google path (not Zernio's).
    const direct = async (p: PostRow) => p.platform === "google_business" && (await gbp.route(p)) === "google";

    // ── Hand-publishing reminders (non-Business-Profile posts not sent through Zernio) ──
    if (opts.mode === "tick") {
      for (const r of await store.openReminders()) {
        const p = await store.post(r.post_id);
        if (!p) continue; // deleted: its runs went with it
        const why = p.publish_status === "published" ? "Marked published"
          : p.publish_status !== "scheduled" ? "No longer scheduled"
          : p.scheduled_at && Date.parse(p.scheduled_at) > at.getTime() ? "Rescheduled for later"
          : null;
        if (!why) continue;
        if (r.task_id) await store.closeTask(r.task_id, `${why}.`);
        await run({ post_id: r.post_id, client_id: r.client_id, mode: "reminder", outcome: "reminder_closed", detail: why, task_id: r.task_id, transport: "manual" });
      }
      for (const p of await store.dueHandPosts(at.toISOString())) {
        if (await store.reminderOpen(p.id)) continue;
        if (await fb.routable(p)) continue; // the publisher sends it through Zernio
        const label = PLATFORM_LABEL[p.platform] ?? p.platform;
        const task_id = await store.openTask({
          client_id: p.client_id, key: "post_by_hand", post_id: p.id,
          title: `Post this by hand: ${label} — ${(p.copy ?? "").trim().slice(0, 60)}`,
          notes: `Scheduled for ${p.scheduled_at}. Publish it on ${label} yourself, then use Mark published on ${postLink(p)}. post_id=${p.id}`,
        });
        await run({ post_id: p.id, client_id: p.client_id, mode: "reminder", outcome: "reminder_opened",
          detail: `${label} post due ${p.scheduled_at}`, task_id, transport: "manual" });
      }
    }

    // ── Switch and pilot list ──
    report.enabled = settings.enabled;
    if (!settings.enabled) {
      if (opts.postId) {
        const p = await store.post(opts.postId);
        if (p) await blockOnce(p, "now", "The publisher is switched off (Settings → Publisher).", null, p.platform === "facebook" || (p.platform === "google_business" && !(await direct(p))) ? "zernio" : "google");
      }
      return report;
    }
    const piloted = (clientId: string) => settings.clients.includes(clientId);

    // ── Google, lazily, once per run ──
    let google: ReturnType<typeof googleClient> | null = null;
    let googleBlock: string | null = null;
    const ensureGoogle = async () => {
      if (google || googleBlock) return;
      const clientId = (await store.secret("GOOGLE_OPS_CLIENT_ID")) ?? (await store.secret("GSC_CLIENT_ID"));
      const clientSecret = (await store.secret("GOOGLE_OPS_CLIENT_SECRET")) ?? (await store.secret("GSC_CLIENT_SECRET"));
      const refresh = await store.secret("GOOGLE_OPS_REFRESH_TOKEN");
      const t = await refreshToken(deps.fetch, { clientId, clientSecret, refreshToken: refresh }, deps.googleTimeoutMs);
      if ("blocked" in t) { googleBlock = t.blocked; return; }
      google = googleClient(deps.fetch, t.token, deps.googleTimeoutMs);
      await resolve({ keys: ["publisher_connect_google"] }, "Google sign-in works again.");
    };
    // Closes publisher tasks once the publisher itself has verified the fix.
    const resolve = async (f: { keys: string[]; client_id?: string; post_id?: string }, why: string) => {
      const closed = await store.closeOpenTasks(f, `Resolved automatically by the publisher: ${why}`);
      if (closed.length) report.resolved.push(...closed);
    };
    const postResolved = (p: PostRow, why: string) =>
      resolve({ keys: POST_TASK_KEYS, client_id: p.client_id, post_id: p.id }, why);

    const locations = new Map<string, { loc: Location } | { blocked: string }>();
    const locationFor = async (clientId: string) => {
      if (!locations.has(clientId)) {
        const client = await store.client(clientId);
        if (!client) { locations.set(clientId, { blocked: "Client not found." }); }
        else {
          const r = await google!.locate(client);
          if ("blocked" in r) locations.set(clientId, r);
          else {
            if (r.found) await store.setGbpLocation(clientId, `${r.loc.account}/${r.loc.location}`);
            locations.set(clientId, { loc: r.loc });
            await resolve({ keys: ["publisher_profile_access"], client_id: clientId }, "the client's Business Profile is reachable.");
          }
        }
      }
      return locations.get(clientId)!;
    };

    // Preflight shared by every path. Returns the location, or null after
    // recording the block (and opening the TOM task when a person must act).
    const preflight = async (p: PostRow, mode: RunRow["mode"]): Promise<Location | null> => {
      if (p.platform !== "google_business") {
        await blockOnce(p, mode, "Only Business Profile posts are published by the publisher; mark this one published by hand.");
        return null;
      }
      if (!piloted(p.client_id)) {
        await blockOnce(p, mode, "This client is not on the publisher's pilot list (Settings → Publisher).");
        return null;
      }
      const problems = channelProblems((p.approved_snapshot ?? {}) as Snapshot);
      if (problems.length) {
        const detail = `Not publishable as approved: ${problems.map((x) => x.message).join(" ")}`;
        if (p.publish_status === "scheduled") await store.unschedule(p.id);
        const task_id = await store.openTask({
          client_id: p.client_id, key: "publisher_fix_post", post_id: p.id,
          title: "Fix a Business Profile post before it can publish",
          notes: `${detail} Reopen the post, fix it, get it approved and schedule it again: ${postLink(p)}. post_id=${p.id}`,
        });
        await run({ post_id: p.id, client_id: p.client_id, mode, outcome: "blocked", detail, task_id });
        return null;
      }
      await ensureGoogle();
      if (googleBlock) {
        const task_id = await store.openTask({
          client_id: p.client_id, key: "publisher_connect_google",
          title: "Connect Google so Business Profile posts can publish",
          notes: `${googleBlock} Posts stay scheduled and publish on the next run after it is fixed.`,
        });
        await blockOnce(p, mode, googleBlock, task_id);
        return null;
      }
      const l = await locationFor(p.client_id);
      if ("blocked" in l) {
        const task_id = await store.openTask({
          client_id: p.client_id, key: "publisher_profile_access",
          title: "Give Compass manager access to the client's Business Profile",
          notes: `${l.blocked} Posts stay scheduled and publish on the next run after access is granted.`,
        });
        await blockOnce(p, mode, l.blocked, task_id);
        return null;
      }
      return l.loc;
    };

    const finishFailure = async (p: PostRow, mode: RunRow["mode"], attempts: number, status: number | null, detail: string) => {
      await store.markFailed(p.id, detail);
      const transient = isTransient(status);
      const final = !transient || attempts >= MAX_ATTEMPTS;
      let task_id: string | null = null;
      if (final) {
        task_id = await store.openTask({
          client_id: p.client_id, key: "publisher_failed", post_id: p.id,
          title: "A Business Profile post failed to publish",
          notes: `${detail} (attempt ${attempts} of ${MAX_ATTEMPTS}${transient ? "" : "; not retried automatically"}). Open ${postLink(p)}. post_id=${p.id}`,
        });
      }
      await run({ post_id: p.id, client_id: p.client_id, mode, outcome: "failed", transient, http_status: status, detail, task_id });
    };

    // The window a check looks in: since the post was approved, or since its
    // earliest recorded attempt if that is older (a person may reopen and
    // re-approve the same copy after an attempt that reached Google).
    // Nothing could have been sent before either, and every attempt since —
    // including a claim that only ran a check — falls inside it, so a retry
    // after an ambiguous check still sees the original post. The minute of
    // slack in classifyLocalPost covers a run recorded after its request.
    const checkSince = async (p: PostRow): Promise<string | null> => {
      const first = await store.firstAttemptRunAt(p.id);
      const times = [p.reviewed_at, first, p.last_attempt_at].filter((t): t is string => !!t).map(Date.parse);
      return times.length ? new Date(Math.min(...times)).toISOString() : null;
    };

    // Not exactly one safe match: never re-sent, never recorded published.
    const needsPerson = async (p: PostRow, mode: RunRow["mode"], detail: string) => {
      await store.markFailed(p.id, detail);
      const task_id = await store.openTask({
        client_id: p.client_id, key: "publisher_check_post", post_id: p.id,
        title: "Check the Business Profile before this post is sent again",
        notes: `${detail} The publisher will not re-send it or record it on its own. Look at the profile: if the post is there once, delete any duplicate, then schedule it again or press Publish now on ${postLink(p)} — the publisher finds it and records it without sending. If it is not there, doing the same sends it. If another post has the same text, reopen this one and change its copy. post_id=${p.id}`,
      });
      await run({ post_id: p.id, client_id: p.client_id, mode, outcome: "ambiguous", detail, task_id });
    };
    const recordFound = async (p: PostRow, mode: RunRow["mode"], loc: Location, found: { name: string; searchUrl?: string; createTime?: string }, detail: string) => {
      await store.markPublished(p.id, {
        external_post_id: found.name,
        published_url: found.searchUrl ?? loc.mapsUri ?? `https://mybusiness.googleapis.com/v4/${found.name}`,
        published_at: found.createTime ?? at.toISOString(),
      });
      await run({ post_id: p.id, client_id: p.client_id, mode, outcome: "reconciled", detail });
      await postResolved(p, `found on Google as ${found.name}.`);
    };

    // ── Tasks waiting on a fix the publisher can verify itself ──
    if (opts.mode === "tick") {
      const waiting = await store.openTasks(["publisher_connect_google", "publisher_profile_access"]);
      if (waiting.length) {
        await ensureGoogle();
        if (google) {
          for (const clientId of new Set(waiting.filter((t) => t.key === "publisher_profile_access").map((t) => t.client_id))) {
            if (piloted(clientId)) await locationFor(clientId);
          }
        }
      }
    }

    // ── Stuck: publishing with no answer recorded, or an uncertain 2xx ──
    if (opts.mode === "tick") {
      const before = new Date(at.getTime() - STUCK_AFTER_MINUTES * 60_000).toISOString();
      for (const p of await store.stuckGbpPosts(before)) {
        try {
          // A post whose approval names a Zernio location is read back by
          // gbp.sweep. One the direct path claimed is still reconciled here
          // (reading Google, never sending), even if its client has since
          // switched to Zernio: an earlier attempt is settled before the route
          // changes.
          if (!piloted(p.client_id) || (await gbp.namesLocation(p))) continue;
          await ensureGoogle();
          if (googleBlock) continue;
          const l = await locationFor(p.client_id);
          if ("blocked" in l) continue;
          const listed = await google!.listPosts(l.loc);
          if (!listed.ok) continue; // try again next tick
          const last = await store.latestRun(p.id);
          const rec = reconcileAttempt(listed.posts, expectedLocalPost((p.approved_snapshot ?? {}) as Snapshot), (await checkSince(p))!, {
            complete: listed.complete, acceptedByGoogle: last?.outcome === "uncertain",
          });
          if (rec.kind === "reconciled") await recordFound(p, "sweep", l.loc, rec.post, `Found on Google as ${rec.post.name}`);
          else if (rec.kind === "absent") {
            await finishFailure(p, "sweep", p.publish_attempts, null, "No confirmation from Google for the last attempt; nothing was found on the profile. Safe to retry.");
          } else await needsPerson(p, "sweep", rec.detail);
        } catch {
          // Do not mask a retryable failure with a new terminal run.
          await flagPost(store, p, "Publisher error on this item. Check the last attempt before retrying.").catch(() => null);
        }
      }

      // ── Automatic retries: transient failures, under the cap, after backoff ──
      for (const p of await store.failedGbpPosts()) {
        try {
          if (!piloted(p.client_id) || !p.last_attempt_at || !(await direct(p))) continue;
          const last = await store.latestRun(p.id);
          if (!last || last.outcome !== "failed" || !last.transient) continue;
          const due = nextRetryAt(p.last_attempt_at, p.publish_attempts);
          if (!due || due > at) continue;
          if (await store.retry(p.id)) {
            await run({ post_id: p.id, client_id: p.client_id, mode: "retry", outcome: "retry_scheduled",
              detail: `Attempt ${p.publish_attempts + 1} of ${MAX_ATTEMPTS}` });
          }
        } catch {
          // Do not mask a retryable failure with a new terminal run.
          await flagPost(store, p, "Publisher error on this item. Check the last attempt before retrying.").catch(() => null);
        }
      }

      // ── Through Zernio: read back in-flight posts, retries ──
      await fb.sweep();
      await gbp.sweep();
    }

    // ── Due posts (or the one post a person asked to publish now) ──
    let queue: PostRow[] | AsyncIterable<PostRow>;
    if (opts.postId) {
      const p = await store.post(opts.postId);
      queue = p && p.publish_status === "scheduled" ? [p] : [];
      if (p && p.publish_status !== "scheduled") note(p.id, "skipped", `The post is ${p.publish_status}.`);
    } else {
      queue = duePages(store.dueGbpPosts,at.toISOString());
    }
    const usedLocations = new Set<string>();
    const usedZernioLocations = new Set<string>();
    let claimed = 0;
    for await (const p of queue) {
      try {
        if (claimed >= MAX_POSTS_PER_TICK) break;
        const mode: RunRow["mode"] = opts.mode === "now" ? "now" : "tick";
        if (p.platform === "facebook") {
          if (await fb.publish(p, mode)) claimed++;
          continue;
        }
        if (!(await direct(p))) {
          // Business Profile through Zernio: one post per location per run.
          const where = ((p.approved_snapshot ?? {}) as { social_account_id?: string | null }).social_account_id ?? `client:${p.client_id}`;
          if (usedZernioLocations.has(where)) continue;
          if (await gbp.publish(p, mode)) { claimed++; usedZernioLocations.add(where); }
          continue;
        }
        const loc = await preflight(p, mode);
        if (!loc) continue;
        const locKey = `${loc.account}/${loc.location}`;
        if (usedLocations.has(locKey)) continue; // one post per location per run
        const previousAttemptAt = p.last_attempt_at;

        const c = await store.claim(p.id);
        if (!c.ok) {
          if (c.error) {
            // 0045 refused the claim: what the approval stood on changed.
            await store.recheck(p.id);
            await run({post_id:p.id,client_id:p.client_id,mode,outcome:"lapsed",detail:c.error,task_id:await flagPost(store,p,c.error)});
          }
          continue;
        }
        claimed++;
        usedLocations.add(locKey);
        const row = c.row;
        const snap = (row.approved_snapshot ?? {}) as Snapshot;

        // An earlier attempt may have reached Google without an answer: look
        // before sending again.
        if (row.publish_attempts > 1 && previousAttemptAt) {
          const listed = await google!.listPosts(loc);
          if (!listed.ok) {
            await finishFailure(row, mode, row.publish_attempts, listed.answer.status, `Could not check Google before re-sending: ${googleMessage(listed.answer)}`);
            continue;
          }
          const rec = reconcileAttempt(listed.posts, expectedLocalPost(snap), (await checkSince(row)) ?? previousAttemptAt, { complete: listed.complete, acceptedByGoogle: false });
          if (rec.kind === "reconciled") {
            await recordFound(row, mode, loc, rec.post, `Already on Google as ${rec.post.name}; not sent again`);
            continue;
          }
          if (rec.kind === "ambiguous") {
            await needsPerson(row, mode, rec.detail);
            continue;
          }
        }

        let photoUrl: string | null = null;
        const asset = (snap.assets ?? [])[0];
        if (asset) {
          photoUrl = asset.storage_path ? await store.signPhoto(asset.storage_path, SIGNED_URL_SECONDS) : asset.url;
          if (!photoUrl) {
            await finishFailure(row, mode, row.publish_attempts, null, "Could not create a link to the photo in storage.");
            continue;
          }
        }

        const answer = await google!.createPost(loc, buildLocalPost(snap, photoUrl));
        if (answer.ok) {
          const created = answer.json as { searchUrl?: string; createTime?: string } | null;
          const name = createdPostName(answer.json);
          if (!name) {
            // Accepted, but not identified: nothing is recorded or re-sent. The
            // post stays publishing and the stuck sweep checks the profile.
            await run({ post_id: row.id, client_id: row.client_id, mode, outcome: "uncertain", http_status: answer.status,
              detail: `Google answered ${answer.status} without naming the post; the profile is checked before anything else happens.` });
            continue;
          }
          await store.markPublished(row.id, {
            external_post_id: name,
            published_url: created?.searchUrl ?? loc.mapsUri ?? `https://mybusiness.googleapis.com/v4/${name}`,
            published_at: created?.createTime ?? at.toISOString(),
          });
          await run({ post_id: row.id, client_id: row.client_id, mode, outcome: "published", http_status: answer.status, detail: name });
          await postResolved(row, `published as ${name}.`);
        } else {
          await finishFailure(row, mode, row.publish_attempts, answer.status, googleMessage(answer));
        }
      } catch {
        // Do not mask a retryable failure with a new terminal run.
        await flagPost(store, p, "Publisher error on this item. Check the last attempt before retrying.").catch(() => null);
      }
    }

    // ── Due Facebook posts routed through Zernio (one per Page per run) ──
    if (opts.mode === "tick") {
      const usedPages = new Set<string>();
      for await (const p of duePages(store.dueFacebookPosts,at.toISOString())) {
        try {
          if (claimed >= MAX_POSTS_PER_TICK) break;
          if (!(await fb.routable(p))) continue; // a hand-posting reminder covers it
          const page = p.social_account_id ?? "";
          if (usedPages.has(page)) continue;
          if (await fb.publish(p, "tick")) { claimed++; usedPages.add(page); }
        } catch {
          // Do not mask a retryable failure with a new terminal run.
          await flagPost(store, p, "Publisher error on this item. Check the last attempt before retrying.").catch(() => null);
        }
      }
    }
    return report;
  }

  // Read-only and binding modes. None of them publishes anything.
  async function facebookMode(body: Record<string, unknown>, who: { cron: boolean; admin: boolean }): Promise<Response> {
    const zctx = {
      store, fetch: deps.fetch, at: now(), settings: await store.settings(),
      note: () => {}, run: () => Promise.reject(new Error("This mode records nothing.")), resolve: () => Promise.resolve(),
    };
    const fb = createFacebookPath(zctx);
    const gbp = createGbpPath(zctx);
    if (body.mode === "preflight") {
      const fixture = body.fixture as Parameters<typeof fb.preflight>[0]["fixture"];
      const postId = typeof body.post_id === "string" ? body.post_id : undefined;
      const platform = postId ? (await store.post(postId))?.platform : fixture?.platform;
      const path = platform === "google_business" ? gbp : fb;
      return Response.json(await path.preflight({ post_id: postId, fixture }));
    }
    if (body.mode === "zernio_accounts") return Response.json(await fb.accountsReport());
    if (body.mode === "zernio_gbp_accounts") return Response.json(await gbp.accountsReport());
    if (body.mode === "zernio_gbp_bind") {
      if (!who.cron && !who.admin) return Response.json({ error: "Only a team admin binds a Business Profile location." }, { status: 403 });
      if (typeof body.client_id !== "string" || typeof body.zernio_account_id !== "string" || typeof body.location_id !== "string") {
        return Response.json({ error: "Give client_id, zernio_account_id and location_id." }, { status: 400 });
      }
      const r = await gbp.bind(body.client_id, body.zernio_account_id, body.location_id);
      return Response.json(r, { status: r.status });
    }
    // zernio_bind: a team admin or the operator door.
    if (!who.cron && !who.admin) return Response.json({ error: "Only a team admin binds a Zernio account." }, { status: 403 });
    if (typeof body.social_account_id !== "string" || typeof body.zernio_account_id !== "string") {
      return Response.json({ error: "Give social_account_id and zernio_account_id." }, { status: 400 });
    }
    const r = await fb.bind(body.social_account_id, body.zernio_account_id);
    return Response.json(r, { status: r.status });
  }

  async function handle(req: Request): Promise<Response> {
    const body = await req.json().catch(() => ({}));
    const cron = await store.secret("SYNC_CRON_SECRET");
    const isCron = !!cron && req.headers.get("x-cron-secret") === cron;
    if (isCron && (body?.mode ?? "tick") === "tick") {
      return Response.json(await tick({ mode: "tick" }));
    }
    const FB_MODES = ["preflight", "zernio_accounts", "zernio_bind", "zernio_gbp_accounts", "zernio_gbp_bind"];
    if (isCron && FB_MODES.includes(body?.mode)) return facebookMode(body, { cron: true, admin: false });
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
    const member = await store.teamMemberForJwt(jwt);
    if (!member) return Response.json({ error: "forbidden" }, { status: isCron || jwt ? 403 : 401 });
    if (FB_MODES.includes(body?.mode)) {
      return facebookMode(body, { cron: false, admin: body.mode === "zernio_bind" || body.mode === "zernio_gbp_bind" ? await store.memberIsAdmin(member) : false });
    }
    if (body?.mode !== "now" || typeof body?.post_id !== "string") {
      return Response.json({ error: "A team member may ask to publish one post now ({ mode: \"now\", post_id }), or use preflight / zernio_accounts / zernio_bind / zernio_gbp_accounts / zernio_gbp_bind" }, { status: 400 });
    }
    return Response.json(await tick({ mode: "now", postId: body.post_id }));
  }

  return { tick, handle };
}
