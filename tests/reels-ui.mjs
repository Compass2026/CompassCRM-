// End-to-end browser check of Facebook Reels (20261225190000): draft → upload →
// playback on the post and Review pages → approval → the per-Page switch →
// schedule → the publisher → the provider's receipt. Run by
// `npm run test:reels-ui` (scripts/test-tasks-ui.sh), which provides a real
// Postgres replay behind PostgREST. source-assets and post-publisher are the
// deployed handlers and stores; Storage is a stub that keeps real bytes and
// its storage.objects rows; Zernio is fake. Fictional client and a generated
// colour-and-tone video; nothing leaves the machine.
import assert from "node:assert/strict";
import http from "node:http";
import { createHash, createHmac } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createClient } from "@supabase/supabase-js";
import { createPostPublisher } from "../supabase/functions/post-publisher/handler.ts";
import { createStore as publisherStore } from "../supabase/functions/post-publisher/store.ts";
import { createSourceAssets } from "../supabase/functions/source-assets/handler.ts";
import { createStore as sourceStore } from "../supabase/functions/source-assets/store.ts";

const { PGRST_URL, JWT_SECRET, PSQL, PSQL_ADMIN } = process.env;
assert.ok(PGRST_URL && JWT_SECRET && PSQL && PSQL_ADMIN, "run through npm run test:reels-ui");
const SHOTS = process.env.SCREENSHOTS ?? null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const TEAM = { id: "00000000-0000-4000-a000-000000000001", email: "sandbox-team@compassmarketing.ai" };
const C = "00000000-0000-4000-b000-0000000000e1";
const SVC = "00000000-0000-4000-b100-0000000000e1";
const FB = "00000000-0000-4000-b200-0000000000e1";
const ZACC = "e1e1e1e1e1e1e1e1e1e1e1e1";
const PAGE = "555444333222";
const ZKEY = "sk_publish_sandbox_reels";
const COPY = "Sandbox Reel Interiors designs kitchens in Columbia, Missouri.";
const fixture = (n) => fileURLToPath(new URL(`./fixtures/reels/${n}`, import.meta.url));
const GOOD = readFileSync(fixture("good.mp4"));
const SHA = createHash("sha256").update(GOOD).digest("hex");

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const sign = (claims) => { const h = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`; return `${h}.${createHmac("sha256", JWT_SECRET).update(h).digest("base64url")}`; };
const verify = (t) => { const [h, p, s] = (t ?? "").split("."); return s && createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url") === s ? JSON.parse(Buffer.from(p, "base64url")) : null; };
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const run = (psql, q) => execFileSync("/bin/sh", ["-c", `${psql} -c "$Q"`], { env: { ...process.env, Q: q }, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
const sql = (q) => run(PSQL, q);
const sqlAdmin = (q) => run(PSQL_ADMIN, `set session_replication_role = replica; ${q}`);

// ── Supabase's gateway: Auth /user, PostgREST, Storage with real bytes, the two functions ──
const files = new Map();
const unexpected = [];
const read = async (req) => { const b = []; for await (const c of req) b.push(c); return Buffer.concat(b); };
let clock = new Date();
const gateway = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  const json = (status, body) => { res.writeHead(status, { "content-type": "application/json", ...cors }); res.end(JSON.stringify(body)); };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  if (url.pathname === "/auth/v1/user") {
    return verify(bearer)?.sub === TEAM.id ? json(200, { ...TEAM, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-09-01T00:00:00Z" }) : json(401, { message: "invalid JWT" });
  }
  if (url.pathname.startsWith("/rest/v1/")) {
    const body = await read(req);
    const headers = Object.fromEntries(["authorization", "content-type", "prefer", "accept", "range", "accept-profile", "content-profile"].filter((k) => req.headers[k]).map((k) => [k, req.headers[k]]));
    const up = await fetch(`${PGRST_URL}${url.pathname.slice(8)}${url.search}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
    const h = {};
    for (const k of ["content-type", "content-range", "preference-applied", "location"]) if (up.headers.get(k)) h[k] = up.headers.get(k);
    res.writeHead(up.status, h);
    return res.end(Buffer.from(await up.arrayBuffer()));
  }
  const fn = url.pathname.match(/^\/functions\/v1\/(post-publisher|source-assets)$/)?.[1];
  if (fn) {
    const a = await functions()[fn].handle(new Request(`http://fn/${fn}`, { method: "POST", headers: { authorization: req.headers.authorization ?? "", "content-type": "application/json" }, body: await read(req) }));
    return json(a.status, await a.json());
  }
  const P = "/storage/v1/object";
  const role = verify(bearer)?.role;
  if (url.pathname === `${P}/list/brand-assets`) {
    const { prefix, search } = JSON.parse(await read(req));
    return json(200, [...files.keys()].filter((f) => f.startsWith(prefix) && f.includes(search)).map((f) => ({ name: f.split("/").pop(), id: "x" })));
  }
  const signUp = url.pathname.match(/^\/storage\/v1\/object\/upload\/sign\/brand-assets\/(.+)$/)?.[1];
  if (signUp && req.method === "POST") return role === "service_role" ? json(200, { url: `/object/upload/sign/brand-assets/${signUp}?token=up-${b64(signUp)}` }) : json(403, { message: "service only" });
  if (signUp && req.method === "PUT") {
    if (url.searchParams.get("token") !== `up-${b64(signUp)}`) return json(400, { message: "bad token" });
    const form = await new Response(await read(req), { headers: { "content-type": req.headers["content-type"] } }).formData();
    const file = [...form.values()].find((v) => typeof v !== "string");
    const bytes = Buffer.from(await file.arrayBuffer());
    files.set(signUp, { bytes, type: file.type });
    sqlAdmin(`insert into storage.objects (bucket_id, name, metadata) values ('brand-assets', '${signUp}', '{"size": ${bytes.length}, "mimetype": "${file.type}"}')`);
    return json(200, { Key: `brand-assets/${signUp}` });
  }
  if (url.pathname === `${P}/sign/brand-assets` && req.method === "POST") {
    const { paths } = JSON.parse(await read(req));
    return role === "authenticated" || role === "service_role" ? json(200, paths.map((path) => ({ path, signedURL: files.has(path) ? `/object/sign/brand-assets/${path}?token=t` : null, error: files.has(path) ? null : "not found" }))) : json(400, { message: "signed-in only" });
  }
  const get = url.pathname.match(/^\/storage\/v1\/object\/(?:sign\/|authenticated\/)?brand-assets\/(.+)$/)?.[1];
  if (get && req.method === "GET") {
    const f = files.get(get);
    if (!f || !(url.searchParams.get("token") === "t" || role === "service_role")) return json(404, { message: "Object not found" });
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const from = m ? Number(m[1]) : 0, to = m && m[2] ? Number(m[2]) : f.bytes.length - 1;
    res.writeHead(m ? 206 : 200, { "content-type": f.type, "accept-ranges": "bytes", "content-length": to - from + 1, ...(m ? { "content-range": `bytes ${from}-${to}/${f.bytes.length}` } : {}) });
    return res.end(f.bytes.subarray(from, to + 1));
  }
  unexpected.push(`${req.method} ${url.pathname}`);
  json(404, {});
});
await new Promise((r) => gateway.listen(0, "127.0.0.1", r));
const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;

// ── A fake Zernio that echoes platform data, as the real one does ──
const z = { writes: [], uploaded: null, posts: new Map() };
const zfetch = async (u, init = {}) => {
  const url = new URL(String(u)), method = init.method ?? "GET";
  const json = (s, b) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
  if (method !== "GET") z.writes.push(`${method} ${url.pathname}`);
  if (url.host === "upload.zernio.test") { z.uploaded = { type: init.headers["Content-Type"], bytes: Buffer.from(await init.body.arrayBuffer()) }; return new Response(null, { status: 200 }); }
  assert.equal(init.headers.Authorization, `Bearer ${ZKEY}`);
  const path = url.pathname.replace(/^\/api/, "");
  if (path === "/v1/accounts") return json(200, { accounts: [{ _id: ZACC, platform: "facebook", displayName: "Sandbox Reel Page", isActive: true }], pagination: { pages: 1 } });
  if (path.endsWith("/facebook-page")) return json(200, { pages: [{ id: PAGE, name: "Sandbox Reel Page" }], selectedPageId: PAGE });
  if (path.endsWith("/health")) return json(200, { status: "healthy", tokenStatus: { valid: true }, permissions: { posting: [{ scope: "pages_manage_posts", granted: true, required: true }] } });
  if (path === "/v1/media/presign") { const b = JSON.parse(init.body); return json(200, { uploadUrl: `https://upload.zernio.test/${b.filename}`, publicUrl: `https://media.zernio.com/${b.filename}` }); }
  if (method === "POST" && path === "/v1/posts") {
    const body = JSON.parse(init.body); z.body = body;
    const post = { _id: "zreel0000000000000000001", content: body.content, status: "published", platforms: [{ platform: "facebook", accountId: { _id: ZACC }, platformSpecificData: body.platforms[0].platformSpecificData,
      status: "published", platformPostId: `${PAGE}_777`, platformPostUrl: "https://www.facebook.com/reel/777", publishedAt: new Date().toISOString() }] };
    z.posts.set(post._id, post);
    return json(201, { post });
  }
  if (path.startsWith("/v1/posts/")) return json(200, { post: z.posts.get(path.split("/").pop()) });
  return json(404, { error: path });
};
let built;
const functions = () => built ??= (() => {
  const service = createClient(gatewayUrl, sign({ role: "service_role", exp: exp() }), { auth: { persistSession: false, autoRefreshToken: false } });
  return { "post-publisher": createPostPublisher({ store: publisherStore(service), fetch: zfetch, now: () => clock }), "source-assets": createSourceAssets({ store: sourceStore(service) }) };
})();

// ── Fixture ──
sql(`update team_members set role = 'admin' where email = '${TEAM.email}'`);
sql(`select vault.create_secret('${ZKEY}', 'ZERNIO_PUBLISH_API_KEY')`);
sql(`insert into clients (id, name, city, state, status) values ('${C}', 'Sandbox Reel Interiors', 'Columbia', 'MO', 'active')`);
sql(`insert into services (id, client_id, name, status) values ('${SVC}', '${C}', 'Kitchen Design', 'approved')`);
sqlAdmin(`insert into social_accounts (id, client_id, platform, external_account_id, display_name, publish_provider, publish_account_id, publish_page_id, publish_account_name,
            publish_verified_at, publish_health, publish_enabled, publish_enabled_by, publish_enabled_at)
          values ('${FB}', '${C}', 'facebook', '${PAGE}', 'Sandbox Reel Page', 'zernio', '${ZACC}', '${PAGE}', 'Sandbox Reel Page', now(), '{"status": "healthy"}', true,
            (select id from team_members where email = '${TEAM.email}'), now())`);
sql(`update app_settings set value = jsonb_build_object('enabled', true, 'clients', jsonb_build_array('${C}')) where key = 'publisher'`);

const port = Number(process.env.REELS_UI_PORT ?? 3437);
const base = `http://127.0.0.1:${port}`;
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", ...(process.env.NEXT_START ? ["start"] : ["dev"]), "--hostname", "127.0.0.1", "--port", String(port)], {
  env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: gatewayUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: sign({ role: "anon", exp: exp() }), NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
for (const s of [app.stdout, app.stderr]) s.on("data", (c) => { logs = (logs + c).slice(-8000); });

const checks = [];
const ok = (n) => { checks.push(n); console.log(`  ✔ ${n}`); };
let browser, page;
try {
  for (let i = 0; i < 120; i++) { if (app.exitCode !== null) throw new Error(logs); try { await fetch(`${base}/login`); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage"] } : { channel: process.env.CHROME_CHANNEL ?? "chrome" }) });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const session = { access_token: sign({ sub: TEAM.id, role: "authenticated", aud: "authenticated", email: TEAM.email, exp: exp() }), refresh_token: "local", expires_at: exp(), expires_in: 3600, token_type: "bearer", user: { ...TEAM, aud: "authenticated" } };
  await ctx.addCookies([{ name: "sb-127-auth-token", value: `base64-${b64(session)}`, domain: "127.0.0.1", path: "/" }]);
  page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true }); } };
  // Plays the video for real: decoded size, then the clock moving.
  const plays = async (sel) => {
    const v = page.locator(sel);
    await v.waitFor();
    return v.evaluate(async (el) => {
      el.muted = true;
      await el.play();
      for (let i = 0; i < 100 && el.currentTime < 0.3; i++) await new Promise((r) => setTimeout(r, 50));
      const r = { w: el.videoWidth, h: el.videoHeight, t: el.currentTime, d: el.duration, controls: el.controls };
      el.pause();
      return r;
    });
  };

  // ── Draft ──
  await page.goto(`${base}/clients/${C}/social`, { waitUntil: "networkidle" });
  if (!(await page.locator("#platform").isVisible())) await page.getByText(/new post|new draft/i).first().click();
  assert.equal(await page.locator("#post_type option").allTextContents().then((t) => t.some((x) => /Reel/.test(x))), false, "no Reel for a Business Profile post");
  await page.selectOption("#platform", "facebook");
  await page.selectOption("#post_type", "reel");
  assert.equal(await page.locator("#cta_type").count(), 0, "a Reel has no button fields");
  await page.selectOption("#search_intent", "navigational");
  await page.fill("#copy", COPY);
  await page.check("input[name=crm_facts_only]");
  await page.selectOption("#service_id", SVC);
  await page.getByRole("button", { name: "Create draft" }).click();
  await page.waitForURL(/\/social\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop();
  assert.equal(sql(`select post_type || '|' || social_account_id from social_posts where id = '${id}'`), `reel|${FB}`);
  ok("Reel is offered for Facebook only, without a button; the draft names the client's Page");

  // ── Upload ──
  await page.setInputFiles("#reel-file", fixture("square.mp4"));
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page.locator("[data-reel-uploader]").getByText(/A Reel is vertical 9:16; this video is 720×720/).waitFor();
  assert.equal(sql(`select count(*) from brand_assets where client_id = '${C}' and kind = 'video'`), "0");
  await page.setInputFiles("#reel-file", fixture("good.mp4"));
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page.locator("[data-post-media-video]").waitFor();
  assert.equal(sql(`select ba.content_hash || '|' || pa.content_hash || '|' || (ba.content_measurement->>'duration_ms') from post_assets pa join brand_assets ba on ba.id = pa.brand_asset_id where pa.post_id = '${id}'`), `${SHA}|${SHA}|3500`);
  assert.equal(await page.locator("[data-reel-uploader]").count(), 0, "one video only");
  ok("A square video is refused with the reason; the vertical one is uploaded, measured from storage, hashed and attached");
  let p = await plays("[data-post-media-video]");
  assert.deepEqual([p.w, p.h, p.controls], [540, 960, true]);
  assert.ok(p.t >= 0.3 && Math.abs(p.d - 3.5) < 0.2, JSON.stringify(p));
  await shot("reel-post-page");
  ok("The post page plays the stored video");

  // ── Review ──
  await page.getByRole("button", { name: "Submit for review" }).click();
  await page.getByRole("button", { name: /^Approve/ }).first().waitFor();
  await page.goto(`${base}/review?client=${C}`, { waitUntil: "networkidle" });
  const card = page.locator(`[data-review-card="${id}"]`);
  await card.getByText("Reel · good · 540×960 · 0:04").waitFor();
  p = await plays(`[data-review-card="${id}"] video`);
  assert.deepEqual([p.w, p.h], [540, 960]);
  assert.ok(p.t >= 0.3);
  assert.equal(await card.locator("[data-approve-schedule]").count(), 0, "with Reels off, only Approve only is offered");
  await card.getByText(/Reels are switched off for this Facebook Page/).waitFor();
  await shot("reel-review");
  ok("Review plays the video with its size and length; with Reels off it offers approval without a schedule");

  await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Switch Reels on" }).click();
  await page.getByText(/Approve a Reel for this Page first/).waitFor();
  ok("The Page's Reels switch waits for an approved Reel");

  await page.goto(`${base}/review?client=${C}`, { waitUntil: "networkidle" });
  await card.locator("[data-approve-only] button").click();
  await page.waitForFunction(() => true);
  for (let i = 0; i < 60 && sql(`select review_status from social_posts where id = '${id}'`) !== "approved"; i++) await page.waitForTimeout(250);
  assert.equal(sql(`select review_status || '|' || publish_status || '|' || (approved_snapshot->>'post_type') || '|' || (approved_snapshot#>>'{assets,0,content_hash}') || '|' || approved_destination from social_posts where id = '${id}'`),
    `approved|not_scheduled|reel|${SHA}|facebook:${PAGE}`);
  assert.deepEqual(z.writes, [], "nothing was sent");
  ok("The approval pins the Reel, its video's sha256 and the Page");

  // ── The switch, the dry run, the schedule ──
  await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Switch Reels on" }).click();
  await page.getByText("Reels on", { exact: true }).waitFor();
  await shot("reel-settings");
  assert.equal(sql(`select count(*) from social_accounts where publish_reels_enabled`), "1");
  const auth = { authorization: `Bearer ${session.access_token}`, "content-type": "application/json" };
  const pre = await (await fetch(`${gatewayUrl}/functions/v1/post-publisher`, { method: "POST", headers: auth, body: JSON.stringify({ mode: "preflight", post_id: id }) })).json();
  assert.equal(pre.writes, false);
  assert.equal(pre.media.ok, true);
  assert.equal(pre.request.body.mediaItems[0].type, "video");
  assert.deepEqual(z.writes, [], "the dry run wrote nothing to Zernio");
  ok("An admin switches Reels on for the one Page; the preflight dry run shows the request and sends nothing");

  const at = new Date(Date.now() + 3 * 3600_000);
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Chicago", dateStyle: "short", timeStyle: "short" }).format(at).replace(" ", "T");
  await page.goto(`${base}/clients/${C}/social/${id}`, { waitUntil: "networkidle" });
  await page.locator('input[name="scheduled_at"]').fill(local);
  await page.getByRole("button", { name: /^Schedule/ }).click();
  for (let i = 0; i < 60 && sql(`select publish_status from social_posts where id = '${id}'`) !== "scheduled"; i++) await page.waitForTimeout(250);
  const pub = functions()["post-publisher"];
  await pub.tick({ mode: "tick" });
  assert.deepEqual(z.writes, [], "nothing goes out before its time");
  clock = new Date(at.getTime() + 60_000);
  await pub.tick({ mode: "tick" });
  assert.deepEqual(z.uploaded && [z.uploaded.type, createHash("sha256").update(z.uploaded.bytes).digest("hex")], ["video/mp4", SHA], "the approved bytes");
  assert.deepEqual(z.body.platforms, [{ platform: "facebook", accountId: ZACC, platformSpecificData: { pageId: PAGE, contentType: "reel" } }]);
  assert.deepEqual(z.body.mediaItems.map((m) => m.type), ["video"]);
  assert.equal(z.body.content, COPY);
  assert.equal(sql(`select publish_status || '|' || external_post_id || '|' || published_url from social_posts where id = '${id}'`), `published|${PAGE}_777|https://www.facebook.com/reel/777`);
  await pub.tick({ mode: "tick" });
  assert.equal(z.writes.filter((w) => w.endsWith("/v1/posts")).length, 1, "sent once");
  await page.goto(`${base}/review?client=${C}`, { waitUntil: "networkidle" });
  await card.getByText("https://www.facebook.com/reel/777").waitFor();
  ok("Scheduled: nothing early, then the approved video once as a Reel; the receipt's id and link are recorded and shown");

  assert.deepEqual(errors, []);
  assert.deepEqual(unexpected, []);
  console.log(`Reels browser checks passed (${checks.length}).`);
} catch (e) {
  console.error(e);
  if (page) { await page.screenshot({ path: `${process.env.FAIL_SHOT ?? "/tmp/reels-ui-fail.png"}`, fullPage: true }).catch(() => {}); console.error((await page.locator("body").innerText().catch(() => "")).slice(0, 1500)); }
  console.error(logs.slice(-1500));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  app.kill();
  gateway.close();
}
