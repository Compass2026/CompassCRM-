// End-to-end check for CRM Lite. Run by `npm run test:crm-lite-ui`
// (scripts/test-tasks-ui.sh with UI_SPEC set): a real Postgres replay behind
// PostgREST, `next dev` and Chromium. The gateway serves the real
// inquiry-intake and crm-lite handlers and stores; Twilio is a fake that
// records any send. Fixtures are fictional (Sandbox Client A / B, 555
// numbers, example.test). SCREENSHOTS=dir saves each page.
//
//   - The website's server posts an inquiry with its source token: saved once
//     (a retry is the same inquiry), under the source's client; a token for
//     another source or a client id in the body cannot move it.
//   - Agency: list (newest first, status labels), search, filter, detail with
//     the full message, call / email links, Mark contacted, a note, history.
//   - Setup: the gates are shown closed; SMS alerts off; no text was sent.
//   - Portal contact of client A: Inquiries tab, own inquiries only, close
//     and reopen, a note under their own name; on a phone-sized screen.
//   - Portal contact of client B: client A's inquiry is a 404.
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { createClient } from "@supabase/supabase-js";
import { createInquiryIntake } from "../supabase/functions/inquiry-intake/handler.ts";
import { createStore as createIntakeStore } from "../supabase/functions/inquiry-intake/store.ts";
import { createCrmLite } from "../supabase/functions/crm-lite/handler.ts";
import { createStore as createCrmStore } from "../supabase/functions/crm-lite/store.ts";

const { PGRST_URL, JWT_SECRET, PSQL_ADMIN } = process.env;
assert.ok(PGRST_URL && JWT_SECRET && PSQL_ADMIN, "run through scripts/test-tasks-ui.sh");

const TEAM = { id: "00000000-0000-4000-a000-000000000001", email: "sandbox-team@compassmarketing.ai" };
const PORTAL_A = { id: "00000000-0000-4000-a000-000000000011", email: "portal-a@example.test" };
const PORTAL_B = { id: "00000000-0000-4000-a000-000000000012", email: "portal-b@example.test" };
const users = new Map([TEAM, PORTAL_A, PORTAL_B].map((u) => [u.id, u]));
const CLIENT_A = "00000000-0000-4000-b000-00000000000a";
const CLIENT_B = "00000000-0000-4000-b000-00000000000b";
const TOKEN_A = "cit_SANDBOX-TOKEN-A-NOT-REAL";
const TOKEN_B = "cit_SANDBOX-TOKEN-B-NOT-REAL";

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
function sign(claims) {
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
  return `${head}.${createHmac("sha256", JWT_SECRET).update(head).digest("base64url")}`;
}
function verify(token) {
  const [h, p, s] = (token ?? "").split(".");
  if (!s || createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  return JSON.parse(Buffer.from(p, "base64url").toString());
}
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const anonKey = sign({ role: "anon", exp: exp() });
const serviceKey = sign({ role: "service_role", exp: exp() });
const tokenFor = (u) => sign({ sub: u.id, role: "authenticated", aud: "authenticated", email: u.email, exp: exp() });
const sql = (q) => execFileSync("/bin/sh", ["-c", `${PSQL_ADMIN} -c "$Q"`], { env: { ...process.env, Q: q } }).toString().trim();

const twilio = { sent: [] };
const twilioFetch = async (url, init = {}) => {
  twilio.sent.push({ url, body: init.body });
  return new Response(JSON.stringify({ sid: "SM" + "9".repeat(32), status: "queued" }), { status: 201 });
};

const unexpected = [];
// The lead composer check scripts client-phone's send answers here (armed only
// inside that check); every other time a mutation is unexpected. Nothing here
// reaches Twilio: the composer's own requests are recorded and answered.
const phone = { armed: false, replies: [], sends: [], autosaves: 0, messages: [] };
let intake, crm;
let activityLead;
const gateway = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (url.pathname === "/auth/v1/user") {
    const claims = verify(bearer);
    const u = claims?.sub && users.get(claims.sub);
    res.writeHead(u ? 200 : 401, { "content-type": "application/json" });
    return res.end(JSON.stringify(u ? { ...u, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-09-01T00:00:00Z" } : { message: "invalid JWT" }));
  }
  // Communication UI status only. Mutations are never simulated as successful.
  if (url.pathname === "/functions/v1/client-phone" && phone.armed) {
    const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    const snapshot = () => ({ draft: null, messages: phone.messages, calls: [], number: "+18885550123", recipient: "+16185550142",
      can_send: true, reason: null, voice_ready: false });
    if (body.mode === "autosave") { phone.autosaves++; res.writeHead(200, { "content-type": "application/json" }); return res.end('{"saved":true}'); }
    if (body.mode === "send") {
      phone.sends.push({ body: body.body, request_id: body.request_id });
      const r = phone.replies.shift() ?? { state: "uncertain", code: "send_uncertain" };
      if (r.delay) await new Promise((ok) => setTimeout(ok, r.delay));
      if (r.state === "accepted") phone.messages = [...phone.messages, { id: body.request_id, direction: "outbound", body: body.body,
        provider_status: "queued", created_at: new Date().toISOString() }];
      res.writeHead(r.http ?? 200, { "content-type": "application/json" });
      return res.end(JSON.stringify(r.http ? { error: r.error } : { ...snapshot(), send: { state: r.state, code: r.code } }));
    }
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(body.mode === "voice_status" ? { enabled: false, number: null } : snapshot()));
  }
  if (["/functions/v1/client-mailbox", "/functions/v1/client-phone"].includes(url.pathname)) {
    const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    if (body.mode === "load" && activityLead && body.inquiry_id === activityLead) {
      const when = new Date().toISOString();
      res.writeHead(200, { "content-type":"application/json" });
      return res.end(JSON.stringify(url.pathname.endsWith("client-phone") ? {
        messages:[{ id:"sms",direction:"inbound",body:"Private SMS",provider_status:"received",created_at:when }],
        calls:[{ id:"call",direction:"inbound",status:"completed",duration:35,created_at:when,from_number:"+16185550142",to_number:"+18885550123" }],
        draft:null, can_send:false, voice_ready:false, number:null,
      } : {
        draft:null,messages:[{id:"mail",sender:"jordan@example.test",status:"received",message_at:when,body:"Private email"}],
      }));
    }
    if (!["status", "load", "voice_status"].includes(body.mode)) unexpected.push(`communication mutation: ${body.mode}`);
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ email: "leads@example.test", connected: false, draft: null, messages: [], calls: [], number: null, can_send: false, voice_ready: false, reason: "outbound_disabled" }));
  }
  const fn = url.pathname === "/functions/v1/inquiry-intake" ? intake : url.pathname === "/functions/v1/crm-lite" ? crm : null;
  if (fn) {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers[k] = v;
    const r = await fn.handle(new Request(`http://edge.local${url.pathname}`, { method: req.method, headers, body: req.method === "GET" ? undefined : Buffer.concat(chunks) }));
    res.writeHead(r.status, { "content-type": "application/json" });
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  if (url.pathname.startsWith("/rest/v1/")) {
    const headers = {};
    for (const k of ["authorization", "content-type", "prefer", "accept", "range", "accept-profile", "content-profile"]) if (req.headers[k]) headers[k] = req.headers[k];
    const upstream = await fetch(`${PGRST_URL}${url.pathname.slice(8)}${url.search}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const out = Buffer.from(await upstream.arrayBuffer());
    const h = {};
    for (const k of ["content-type", "content-range", "preference-applied", "location"]) { const v = upstream.headers.get(k); if (v) h[k] = v; }
    res.writeHead(upstream.status, h);
    return res.end(out);
  }
  unexpected.push(`${req.method} ${url.pathname}`);
  res.writeHead(404).end();
});
await new Promise((r) => gateway.listen(0, "127.0.0.1", r));
const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;
const service = createClient(gatewayUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
intake = createInquiryIntake({ store: createIntakeStore(service) });
crm = createCrmLite({ store: createCrmStore(service), provider: (await import("../supabase/functions/_shared/communications/twilio.ts")).createTwilioProvider(twilioFetch),
  webhookBase: async () => "https://sandbox-ref.supabase.co/functions/v1/twilio-webhook" });

// ── Fixtures ───────────────────────────────────────────────────────────────
sql(`update team_members set role = 'admin' where auth_user_id = '${TEAM.id}'`);
sql(`update portal_users set name = 'Alex Owner' where email = 'portal-a@example.test'`);
sql(`insert into crm_lite_settings (client_id, enabled, portal_enabled) values ('${CLIENT_A}', true, true), ('${CLIENT_B}', true, true)`);
sql(`insert into inquiry_sources (client_id, source_key, label, site_url, enabled, secret_name) values
     ('${CLIENT_A}', 'sandbox-a-website', 'Sandbox A website', 'https://a.example.test', true, 'CRM_INTAKE_SANDBOX_A_WEBSITE'),
     ('${CLIENT_B}', 'sandbox-b-website', 'Sandbox B website', 'https://b.example.test', true, 'CRM_INTAKE_SANDBOX_B_WEBSITE')`);
sql(`select vault.create_secret('${TOKEN_A}', 'CRM_INTAKE_SANDBOX_A_WEBSITE'); select vault.create_secret('${TOKEN_B}', 'CRM_INTAKE_SANDBOX_B_WEBSITE')`);
sql(`insert into notification_senders (sender_key, label, provider_account_sid, phone_e164) values ('sandbox_alerts', 'Compass - Notifications (sandbox)', 'AC${"7".repeat(32)}', '+18885550199')`);
sql(`insert into notification_recipients (client_id, phone_e164, name) values ('${CLIENT_A}', '+16185550100', 'Owner mobile')`);

const post = (body, { key = "sandbox-a-website", token = TOKEN_A } = {}) => fetch(`${gatewayUrl}/functions/v1/inquiry-intake`, {
  method: "POST", headers: { "content-type": "application/json", "x-compass-source": key, authorization: `Bearer ${token}` }, body: JSON.stringify(body),
});
const inquiry = (sub, o = {}) => ({ submission_id: sub, name: "Jordan Visitor", email: "jordan@example.test", phone: "(618) 555-0142",
  location: "Edwardsville, IL", service_type: "Kitchen & Bath", budget: "$25,000 - $50,000 (Multi-Room Update)",
  message: "We are remodeling our kitchen.\nCould you call after 5pm?", page_url: "https://a.example.test/contact/",
  submitted_at: new Date().toISOString(), email_status: "accepted", email_provider_id: "resend-fixture-1", ...o });

const checks = [];
const ok = (name) => { checks.push(name); console.log(`  ✓ ${name}`); };

// The website's server → inquiry-intake.
const first = await (await post(inquiry("2b6f0c4e-0000-4000-8000-000000000001"))).json();
const retry = await (await post(inquiry("2b6f0c4e-0000-4000-8000-000000000001"))).json();
assert.equal(first.ok, true);
assert.equal(retry.duplicate, true);
assert.equal(retry.inquiry_id, first.inquiry_id);
await post(inquiry("2b6f0c4e-0000-4000-8000-000000000002", { name: "Jordan Visitor", message: "Also a powder room, separately." }));
await post(inquiry("2b6f0c4e-0000-4000-8000-000000000003", { name: "Casey Neighbor", email: "casey@example.test", phone: "", message: "Window treatments quote." }));
assert.equal((await post(inquiry("2b6f0c4e-0000-4000-8000-000000000004"), { token: TOKEN_B })).status, 401, "B's token cannot use A's source");
const moved = await (await post({ ...inquiry("2b6f0c4e-0000-4000-8000-000000000005"), client_id: CLIENT_B }, { key: "sandbox-b-website", token: TOKEN_B })).json();
assert.equal(sql(`select client_id from inquiries where id = '${moved.inquiry_id}'`), CLIENT_B);
assert.equal(sql(`select count(*) from inquiries where client_id = '${CLIENT_A}'`), "3");
assert.equal(sql(`select count(distinct contact_id) from inquiries where client_id = '${CLIENT_A}'`), "2", "Jordan's two inquiries share one contact");
assert.equal(sql(`select count(*) from notification_jobs where status <> 'blocked'`), "0");
ok("Intake: saved once per submission id under the source's client; separate inquiries share the contact; alerts blocked");

const port = Number(process.env.CRM_LITE_UI_PORT ?? 3433);
const base = `http://127.0.0.1:${port}`;
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
  env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: gatewayUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey, NEXT_TELEMETRY_DISABLED: "1", COMPASS_CONNECT_UNIFIED_UI_CLIENT_ID: CLIENT_A },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
app.stdout.on("data", (c) => { logs = (logs + c).slice(-8000); });
app.stderr.on("data", (c) => { logs = (logs + c).slice(-8000); });

async function contextFor(browser, user, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const session = { access_token: tokenFor(user), refresh_token: "local", expires_at: exp(), expires_in: 3600, token_type: "bearer", user: { ...user, aud: "authenticated" } };
  // The same session on both names of this machine: next dev reports its own
  // origin as localhost, and /api/client-phone refuses a browser write whose
  // Origin differs, so the composer check runs on localhost.
  await context.addCookies(["127.0.0.1", "localhost"].map((domain) => ({ name: "sb-127-auth-token", value: `base64-${b64(session)}`, domain, path: "/" })));
  return context;
}
const shots = process.env.SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); };

let browser;
try {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${base}/login`)).status < 500) break; } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
  const team = await (await contextFor(browser, TEAM)).newPage();
  const errors = [];
  team.on("pageerror", (e) => errors.push(e.message));

  // Visual-only family pass against the same isolated real DB and role.
  const familyRoutes=[
    ["/clients","clients",".game-heading-panel"],
    ["/tasks","tasks",".game-heading-panel"],
    ["/review","review",".game-heading-panel"],
    ["/production","production",".game-heading-panel"],
    ["/brief","brief",".game-heading-panel"],
    ["/settings/password","settings-password",".game-heading-panel"],
    ["/clients/"+CLIENT_A,"client-overview",".game-client-hero"],
    ["/clients/"+CLIENT_A+"/inquiries","client-inquiries",".game-heading-panel"],
    ["/clients/"+CLIENT_A+"/planner","client-planner",".game-heading-panel"],
  ];
  for(const [route,name,selector] of familyRoutes){
    await team.setViewportSize({width:1280,height:900});
    await team.goto(base+route,{waitUntil:"networkidle"});
    await team.locator("main.game-work-area").waitFor();
    await team.locator(selector).first().waitFor({timeout:30000});
    await shot(team,"gamify-family-"+name+"-desktop");
    await team.setViewportSize({width:390,height:844});
    assert.ok(await team.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),name+" mobile layout fits viewport");
    await shot(team,"gamify-family-"+name+"-mobile");
  }
  await team.setViewportSize({width:1280,height:900});


  // Agency organic index fixtures exercise only the isolated local database.
  sql(`insert into rank_runs (id,client_id,status,triggered_by,started_at,completed_at,checks_count) values
    ('00000000-0000-4000-e001-000000000001','${CLIENT_A}','complete','cron',now()-interval '7 days',now()-interval '7 days',1),
    ('00000000-0000-4000-e001-000000000002','${CLIENT_A}','complete','cron',now(),now(),1),
    ('00000000-0000-4000-e001-000000000003','${CLIENT_B}','complete','cron',now(),now(),1);
    update rank_snapshots set site_host='a.example.test', run_id=case when position=9 then '00000000-0000-4000-e001-000000000001'::uuid else '00000000-0000-4000-e001-000000000002'::uuid end
    where keyword_id='00000000-0000-4000-d000-00000000000a' and source='dataforseo';
    insert into keywords (id,client_id,keyword,is_active,is_tracked) values ('00000000-0000-4000-d001-000000000001','${CLIENT_B}','b absent fixture',true,true);
    insert into rank_snapshots(keyword_id,location_id,result_type,position,recorded_at,source,run_id,site_host) values
    ('00000000-0000-4000-d001-000000000001','00000000-0000-4000-c000-00000000000b','organic',null,now(),'dataforseo','00000000-0000-4000-e001-000000000003','b.example.test');
    insert into keywords(client_id,keyword,is_active,is_tracked)
    select '${CLIENT_B}', 'z fixture unmeasured '||lpad(n::text,2,'0'), true,true from generate_series(1,26) n;`);
  const rankURL=base+"/organic-rankings";
  await team.goto(rankURL,{waitUntil:"networkidle"});
  async function assertRankHeadingContrast() {
    const contrast=await team.getByRole("heading",{name:"Organic keyword rankings",exact:true}).evaluate(h=>{
      const l=(s)=>{const rgb=s.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722};
      const fg=l(getComputedStyle(h).color),bg=l(getComputedStyle(h.parentElement).backgroundColor);
      return {ratio:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05),fg:getComputedStyle(h).color};
    });
    assert.equal(contrast.fg,"rgb(255, 255, 255)","explicit white heading");
    assert.ok(contrast.ratio>=4.5,"heading contrast "+contrast.ratio);
  }
  const ranking=team.getByRole("table",{name:"Agency organic rankings table"});
  await assertRankHeadingContrast();
  await ranking.waitFor();
  assert.equal(await ranking.getByRole("rowheader").count(),25);
  assert.match(await ranking.innerText(),/a plumber[\s\S]*a.example.test[\s\S]*#5[\s\S]*#9[\s\S]*Up 4/);
  assert.match(await ranking.innerText(),/b absent fixture[\s\S]*Not found \(top 100\)/);
  assert.match(await ranking.innerText(),/z fixture unmeasured[\s\S]*Not measured/);
  await team.getByRole("link",{name:"Next page"}).click();
  await team.waitForURL(/page=2/);
  assert.equal(await ranking.getByRole("rowheader").count(),4);
  await team.goto(rankURL,{waitUntil:"networkidle"});
  await team.getByLabel("Client",{exact:true}).selectOption(CLIENT_A);
  await team.getByRole("button",{name:"Search",exact:true}).click();
  await team.waitForURL(/client=/);
  assert.equal(await ranking.getByRole("rowheader").count(),1);
  assert.match(await ranking.innerText(),/a plumber/);
  await team.goto(rankURL,{waitUntil:"networkidle"});
  await team.getByLabel("Website",{exact:true}).selectOption("b.example.test");
  await team.getByLabel("Keyword search",{exact:true}).fill("absent");
  await team.getByRole("button",{name:"Search",exact:true}).click();
  await team.waitForURL(/q=absent/);
  assert.equal(await ranking.getByRole("rowheader").count(),1);
  assert.match(await ranking.innerText(),/b absent fixture/);
  await team.getByRole("link",{name:"Summit Electric"}).waitFor();
  await team.setViewportSize({width:390,height:844});
  await assertRankHeadingContrast();
  const mobileCards=team.getByRole("list",{name:"Mobile organic ranking cards"});
  await mobileCards.waitFor();
  assert.equal(await ranking.count(),0,"desktop table is hidden on a phone");
  assert.equal(await mobileCards.getByRole("listitem").count(),1);
  assert.match(await mobileCards.innerText(),/b absent fixture[\s\S]*Not found \(top 100\)/);
  await mobileCards.getByRole("link",{name:"Open Summit Electric report"}).waitFor();
  assert.ok(await team.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),"rankings mobile page stays within viewport");
  await shot(team,"agency-organic-rank-filter-mobile");
  await team.goto(rankURL,{waitUntil:"networkidle"});
  await assertRankHeadingContrast();
  assert.equal(await mobileCards.getByRole("listitem").count(),25);
  const rankedCard=mobileCards.getByRole("listitem").filter({has:team.getByRole("heading",{name:"a plumber",exact:true})});
  const currentRank=rankedCard.locator("[data-rank-value]");
  assert.equal(await currentRank.innerText(),"#5");
  const rankBadgeBox=await currentRank.boundingBox();
  assert.ok(rankBadgeBox&&rankBadgeBox.x>=0&&rankBadgeBox.x+rankBadgeBox.width<=390,"latest rank fits without horizontal scrolling");
  assert.match(await rankedCard.innerText(),/A home[\s\S]*#9[\s\S]*Up 4/);
  assert.match(await mobileCards.innerText(),/z fixture unmeasured[\s\S]*Not measured/);
  if(shots)await rankedCard.screenshot({path:`${shots}/agency-organic-rank-ranked-mobile.png`});
  await team.setViewportSize({width:1280,height:900});
  await team.goto(rankURL,{waitUntil:"networkidle"});
  await assertRankHeadingContrast();
  assert.equal(await mobileCards.count(),0,"mobile cards are hidden on desktop");
  await shot(team,"agency-organic-rank-desktop");
  // Role checks use ordinary synthetic sessions; no bypass or copied session.
  for (const u of [PORTAL_A,PORTAL_B]){
    const deny=await contextFor(browser,u);
    const p=await deny.newPage();
    await p.goto(rankURL,{waitUntil:"networkidle"});
    assert.ok(!p.url().includes("/organic-rankings"));
    assert.equal(await p.getByRole("table",{name:"Agency organic rankings table"}).count(),0);
    await deny.close();
  }
  const guest=await browser.newContext();const gp=await guest.newPage();
  await gp.goto(rankURL,{waitUntil:"networkidle"});
  assert.ok(gp.url().includes("/login"));
  assert.equal(await gp.getByRole("table",{name:"Agency organic rankings table"}).count(),0);
  await guest.close();
  sql(`update team_members set role='member' where auth_user_id='${TEAM.id}'`);
  try{
    await team.goto(rankURL,{waitUntil:"networkidle"});
    assert.ok(!team.url().includes("/organic-rankings"));
    assert.equal(await ranking.count(),0);
    assert.equal(await team.getByRole("link",{name:"Organic Rankings",exact:true}).count(),0);
  }finally{sql(`update team_members set role='admin' where auth_user_id='${TEAM.id}'`)}

  const root = `${base}/clients/${CLIENT_A}/inquiries`;

  await team.goto(root, { waitUntil: "networkidle" });
  assert.ok(await team.getByRole("link", { name: "Inquiries" }).first().isVisible(), "the client tab");
  const names = await team.locator("[data-inquiry-list] li").allInnerTexts();
  assert.equal(names.length, 3);
  assert.match(names[0], /Casey Neighbor/, "newest first");
  assert.ok(names.every((n) => /New/.test(n)), "status labels");
  await shot(team, "agency-list");
  await team.getByRole("searchbox").or(team.getByPlaceholder("Search name, email or phone")).fill("casey");
  await team.getByRole("button", { name: "Search" }).click();
  await team.waitForURL(/q=casey/);
  assert.equal(await team.locator("[data-inquiry-list] li").count(), 1);
  await team.goto(`${root}?q=555-0142`, { waitUntil: "networkidle" });
  assert.equal(await team.locator("[data-inquiry-list] li").count(), 2, "search by phone");
  ok("Agency list: newest first, status labels, search by name and phone");

  await team.goto(`${root}/${first.inquiry_id}`, { waitUntil: "networkidle" });
  assert.equal(await team.locator("[data-inquiry-message]").innerText(), "We are remodeling our kitchen.\nCould you call after 5pm?");
  assert.equal(await team.getByRole("link", { name: "Call from my phone", exact: true }).getAttribute("href"), "tel:+16185550142");
  assert.match(await team.getByRole("link", { name: "Email" }).getAttribute("href"), /^mailto:jordan@example\.test\?subject=/);
  await team.getByRole("button", { name: "Mark contacted" }).click();
  await team.locator("[data-inquiry-status=contacted]").first().waitFor();
  await team.getByLabel("Add a follow-up note").fill("Called back; consultation booked.");
  await team.getByRole("button", { name: "Add note" }).click();
  await team.getByText("Called back; consultation booked.").waitFor();
  const history = await team.locator("[data-inquiry-history]").innerText();
  assert.match(history, /Inquiry received from the website/);
  assert.match(history, /Status: New → Contacted — Sam Team/);
  assert.match(await team.locator("[data-inquiry-note]").innerText(), /Sam Team/);
  assert.match(await team.locator("main").innerText(), /SMS alert: Not sent \(gate closed\) — SMS alerts were off for this client/);
  await shot(team, "agency-detail");
  ok("Agency detail: full message, call / email, Mark contacted, a note with author, history, alert job blocked");

  await team.goto(`${root}/settings`, { waitUntil: "networkidle" });
  const setup = await team.locator("main").innerText();
  assert.match(setup, /Status: Off/);
  assert.match(setup, /○ Twilio toll-free verification recorded approved/);
  assert.ok(!setup.includes(TOKEN_A), "no token on the page");
  assert.ok(await team.getByRole("button", { name: "Turn SMS alerts on" }).isDisabled(), "the switch waits for every gate");
  await shot(team, "agency-setup");
  ok("Setup: SMS off, every gate shown, the switch disabled, no token on the page");

  // The portal contact of client A, on a phone-sized screen.
  const portal = await (await contextFor(browser, PORTAL_A, { width: 390, height: 844 })).newPage();
  portal.on("pageerror", (e) => errors.push(e.message));
  await portal.goto(`${base}/portal`, { waitUntil: "networkidle" });
  assert.equal(await portal.getByRole("navigation",{name:"Compass workspaces"}).count(),0,"legacy full-access customer has no agency switcher");
  await portal.locator(".game-reporting-portal-header").waitFor();
  assert.ok(await portal.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),"reporting portal mobile layout fits viewport");
  await shot(portal,"gamify-family-reporting-portal-mobile");
  await portal.setViewportSize({width:1280,height:900});
  await shot(portal,"gamify-family-reporting-portal-desktop");
  await portal.setViewportSize({width:390,height:844});
  await portal.getByRole("link", { name: "Inquiries" }).click();
  await portal.waitForURL(/\/portal\/inquiries$/);
  assert.equal(await portal.locator("[data-inquiry-list] li").count(), 3);
  assert.ok(!(await portal.content()).includes("Sandbox B"), "only client A's");
  await shot(portal, "portal-list-mobile");
  await portal.goto(`${base}/portal/inquiries/${first.inquiry_id}`, { waitUntil: "networkidle" });
  await portal.getByRole("button", { name: "Close" }).click();
  await portal.locator("[data-inquiry-status=closed]").first().waitFor();
  await portal.getByRole("button", { name: "Reopen" }).click();
  await portal.locator("[data-inquiry-status=new]").first().waitFor();
  await portal.getByLabel("Add a follow-up note").fill("Sent her the lookbook.");
  await portal.getByRole("button", { name: "Add note" }).click();
  await portal.getByText("Sent her the lookbook.").waitFor();
  const portalHistory = await portal.locator("[data-inquiry-history]").innerText();
  assert.match(portalHistory, /Contacted → Closed — Alex Owner/);
  assert.match(portalHistory, /Closed → New — Alex Owner/);
  assert.ok(!(await portal.locator("main").innerText()).includes("SMS alert"), "no delivery internals in the portal");
  await shot(portal, "portal-detail-mobile");
  ok("Portal (phone): Inquiries tab, own inquiries only, close, reopen, a note under their own name");

  const other = await (await contextFor(browser, PORTAL_B)).newPage();
  const res = await other.goto(`${base}/portal/inquiries/${first.inquiry_id}`, { waitUntil: "networkidle" });
  assert.equal(res.status(), 404);
  assert.ok(!(await other.content()).includes("remodeling our kitchen"));
  ok("Portal: client B cannot open client A's inquiry (404)");

  sql(`update portal_users set access_scope='leads_only' where auth_user_id='${PORTAL_A.id}'`);
  await portal.goto(`${base}/portal`, { waitUntil: "networkidle" });
  assert.match(portal.url(), /\/portal\/inquiries$/);
  await portal.locator("[data-client-workspace]").waitFor();
  assert.equal(await portal.locator(".game-reporting-portal-header").count(),0,"legacy leads-only workspace unchanged");
  assert.equal(await portal.locator("[data-connect-v2-ui]").count(),0,"presentation opt-in alone cannot enable Connect");
  for (const path of ["growth", "backlinks", "rankings", "search", "work-log", "reports", "billing"]) {
    await portal.goto(`${base}/portal/${path}`, { waitUntil: "networkidle" });
    assert.match(portal.url(), /\/portal\/inquiries$/, `blocked ${path}`);
  }
  assert.deepEqual(await portal.locator('nav[aria-label="Workspace"] button').allTextContents(), ["Dashboard", "Leads3", "Pipeline", "Inbox"]);
  assert.equal(await portal.getByRole("navigation",{name:"Compass workspaces"}).count(),0,"legacy leads-only customer has no agency switcher");
  const legacyDenied=await contextFor(browser,PORTAL_A,{width:390,height:844});
  try {
    const deniedPage=await legacyDenied.newPage();
    await deniedPage.goto(`${base}/connect-agency`,{waitUntil:"networkidle"});
    assert.ok(!new URL(deniedPage.url()).pathname.startsWith("/connect-agency"),"legacy leads-only customer cannot open internal agency route");
    assert.equal(await deniedPage.getByRole("navigation",{name:"Compass workspaces"}).count(),0);
    assert.equal(await deniedPage.getByRole("heading",{name:"Compass Marketing",exact:true}).count(),0);
  } finally { await legacyDenied.close(); }
  assert.equal(await portal.getByRole("link", { name: "Billing", exact: true }).count(), 0);
  assert.equal(await portal.getByRole("link", { name: "Settings", exact: true }).count(), 0);
  assert.ok(await portal.getByRole("button", { name: "Sign out", exact: true }).isVisible());
  await portal.goto(`${base}/portal/inquiries/${first.inquiry_id}`, { waitUntil: "networkidle" });
  assert.match(portal.url(), new RegExp(`lead=${first.inquiry_id}`));
  // Device calling and browser calling are told apart (BHG, Nov 18 2026).
  const device = portal.getByRole("link", { name: "Call from my phone", exact: true });
  assert.equal(await device.getAttribute("href"), "tel:+16185550142");
  assert.match(await device.getAttribute("title"), /your own number, not the business line/);
  assert.ok(await portal.getByRole("region", { name: "Browser calling on the business line", exact: true }).isVisible());
  assert.equal(await portal.getByRole("link", { name: "Call lead", exact: true }).count(), 0);
  ok("Lead calling: device call link and browser calling are labelled apart");

  // The text composer works like a messaging app (Nov 19 2026).
  phone.armed = true;
  const lead = await (await contextFor(browser, PORTAL_A, { width: 390, height: 844 })).newPage();
  await lead.goto(`http://localhost:${port}/portal/inquiries/${first.inquiry_id}`, { waitUntil: "networkidle" });
  await lead.getByRole("button", { name: "Text message", exact: true }).click();
  const thread = lead.getByRole("region", { name: "Lead text conversation", exact: true });
  const box = thread.getByLabel("Text message", { exact: true });
  const sendButton = thread.locator('button[type="submit"]');
  await box.waitFor();
  assert.equal(await thread.getByRole("button", { name: "Save draft" }).count(), 0, "no Save draft button");
  await thread.getByText(/From \+18885550123 · to \+16185550142/).waitFor();
  assert.ok(await sendButton.isDisabled(), "Send is off while empty");
  // Enter sends; Shift+Enter is a new line; no save step first.
  await box.click();
  await box.pressSequentially("On our way");
  await box.press("Shift+Enter");
  await box.pressSequentially("ETA 9am");
  assert.equal(await box.inputValue(), "On our way\nETA 9am");
  phone.replies.push({ state: "accepted" });
  await box.press("Enter");
  await lead.waitForFunction((el) => el.value === "", await box.elementHandle());
  assert.equal(phone.sends.length, 1);
  assert.equal(phone.sends[0].body, "On our way\nETA 9am");
  await thread.getByText("ETA 9am").waitFor();
  assert.match(await thread.locator("[data-sms-status]").last().innerText(), /^Queued/);
  // A double click is one request.
  await box.fill("Second text");
  phone.replies.push({ state: "accepted", delay: 700 });
  await sendButton.dblclick();
  await thread.getByRole("button", { name: "Sending…" }).waitFor();
  await lead.waitForFunction((el) => el.value === "", await box.elementHandle());
  assert.equal(phone.sends.length, 2, "one request for the double click");
  assert.notEqual(phone.sends[1].request_id, phone.sends[0].request_id);
  // A failure keeps the text and says why; the next press is a new request.
  await box.fill("Third text");
  phone.replies.push({ state: "failed", code: "provider_refused" });
  await sendButton.click();
  await thread.getByRole("alert").filter({ hasText: "carrier refused" }).waitFor();
  assert.equal(await box.inputValue(), "Third text");
  // A refusal (no consent) keeps the text too.
  phone.replies.push({ http: 409, error: "no_consent" });
  await sendButton.click();
  await thread.getByRole("alert").filter({ hasText: "permission to be texted" }).waitFor();
  assert.equal(await box.inputValue(), "Third text");
  assert.notEqual(phone.sends[3].request_id, phone.sends[2].request_id, "a failed press is not reused");
  // Uncertain: the text and the request id stay; the next press only checks it.
  phone.replies.push({ state: "uncertain", code: "send_uncertain" });
  await sendButton.click();
  await thread.getByRole("button", { name: "Check status", exact: true }).waitFor();
  assert.equal(await box.inputValue(), "Third text");
  assert.match(await thread.getByRole("status").innerText(), /won't be sent twice/);
  phone.replies.push({ state: "accepted" });
  await thread.getByRole("button", { name: "Check status", exact: true }).click();
  await lead.waitForFunction((el) => el.value === "", await box.elementHandle());
  assert.equal(phone.sends[5].request_id, phone.sends[4].request_id, "Check status asks about the same press");
  assert.equal(phone.sends.length, 6);
  assert.ok(await sendButton.isDisabled(), "Send is off again once empty");
  await shot(lead, "lead-composer-mobile");
  await lead.context().close();
  phone.armed = false;
  ok("Lead texting: type and Send (Enter / Shift+Enter), no save step, one request per press, failures keep the text, uncertain sends are checked not resent");
  await portal.getByText("Follow-up and internal notes", { exact: true }).click();
  await portal.getByLabel("Add a follow-up note").fill("Leads-only access still works.");
  await portal.getByRole("button", { name: "Add note", exact: true }).click();
  await portal.getByText("Leads-only access still works.", { exact: true }).waitFor();
  assert.equal(await portal.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await shot(portal, "leads-only-mobile");
  // Pipeline uses the same scoped status action and real database history.
  await portal.getByRole("button", { name: "Dashboard", exact: true }).click();
  await portal.getByRole("button", { name: "New: 3 leads", exact: true }).click();
  assert.equal(await portal.getByLabel("Filter by status").inputValue(), "new");
  await portal.getByRole("button", { name: "Pipeline", exact: true }).click();
  const pipelineLead = portal.locator(`[data-pipeline-lead="${first.inquiry_id}"]`);
  await pipelineLead.getByRole("button", { name: "Mark contacted", exact: true }).click();
  await portal.locator(`[data-pipeline-stage="contacted"] [data-pipeline-lead="${first.inquiry_id}"]`).waitFor();
  assert.equal(sql(`select status from inquiries where id='${first.inquiry_id}'`), "contacted");
  assert.ok(await portal.getByRole("button", { name: "New: 2 leads", exact: true }).isVisible());
  assert.ok(await portal.getByRole("button", { name: "Contacted: 1 leads", exact: true }).isVisible());
  await pipelineLead.getByRole("button", { name: "Close", exact: true }).click();
  await portal.locator(`[data-pipeline-stage="closed"] [data-pipeline-lead="${first.inquiry_id}"]`).waitFor();
  assert.equal(sql(`select status from inquiries where id='${first.inquiry_id}'`), "closed");
  await pipelineLead.getByRole("button", { name: "Reopen", exact: true }).click();
  await portal.locator(`[data-pipeline-stage="new"] [data-pipeline-lead="${first.inquiry_id}"]`).waitFor();
  assert.equal(await portal.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await shot(portal, "pipeline-mobile");
  await pipelineLead.getByRole("link").click();
  await portal.getByText("Follow-up and internal notes", { exact: true }).click();
  await portal.getByText("Leads-only access still works.", { exact: true }).waitFor();
  assert.equal(await portal.getByRole("region", { name: "Lead workspace", exact: true }).isVisible(), true);
  await portal.getByRole("button", { name: "Pipeline", exact: true }).click();
  // Another session changes a lead after this board was loaded.
  sql(`set session authorization authenticator; set role authenticated; set request.jwt.claims='{"sub":"${TEAM.id}","role":"authenticated"}'; select crm_inquiry_set_status('${first.inquiry_id}', 'contacted', 'new')`);
  await pipelineLead.getByRole("button", { name: "Close", exact: true }).click();
  await portal.locator(`[data-pipeline-stage="contacted"] [data-pipeline-lead="${first.inquiry_id}"]`).waitFor();
  assert.equal(sql(`select status from inquiries where id='${first.inquiry_id}'`), "contacted", "stale move cannot overwrite another session");
  ok("Pipeline: stage bubbles filter leads; moves persist and refresh counts; closed leads reopen; mobile fits; lead details retain notes; stale moves cannot overwrite");
  await portal.goto(`${base}/workspace-preview/${CLIENT_A}`, { waitUntil: "networkidle" });
  assert.equal(await portal.locator("[data-client-workspace]").count(), 0, "portal contact cannot use team preview");
  await team.goto(`${base}/clients/${CLIENT_A}/workspace-preview`, { waitUntil: "networkidle" });
  assert.equal(team.url(), `${base}/workspace-preview/${CLIENT_A}`);
  await team.locator("[data-client-workspace]").waitFor();
  assert.equal(await team.getByRole("navigation",{name:"Compass workspaces"}).count(),0,"client preview shell must not expose internal switcher");
  assert.equal(await team.getByRole("link", { name: "Production", exact: true }).count(), 0);
  assert.equal(await team.getByRole("link", { name: "Settings", exact: true }).count(), 0);
  await shot(team, "clean-workspace-preview");
  await team.getByRole("button", { name: "Pipeline", exact: true }).click();
  await shot(team, "pipeline-desktop");
  await other.goto(`${base}/portal`, { waitUntil: "networkidle" });
  assert.ok(await other.getByRole("link", { name: "Reports", exact: true }).isVisible(), "other clients retain reporting");
  ok("Leads-only: home and direct reporting URLs redirect; notes and mobile workspace work; preview is team-only without agency navigation; other clients retain reporting");

  // A pilot enrollment changes only that leads-only membership.
  sql(`update crm_lite_settings set workspace_enabled=true where client_id='${CLIENT_A}';
    insert into connect_pilot_access(portal_user_id,client_id)
      select id,client_id from portal_users where auth_user_id='${PORTAL_A.id}';
    insert into content_posts(client_id,title,owner,url,status,origin,published_at) values
      ('${CLIENT_A}','Published safety guide','TOM','https://a.example.test/guide','published','compass','2025-01-01')`);
  const previewWrites = [];
  const watchPreview = request => {
    if (request.method() !== "POST") return;
    if (/\/api\/client-(phone|mailbox)$/.test(request.url())) {
      const mode = request.postDataJSON().mode;
      if (!["status","voice_status","load"].includes(mode)) previewWrites.push(mode);
    } else if (request.headers()["next-action"]) previewWrites.push("server action");
  };
  await team.goto(root, { waitUntil:"networkidle" });
  team.on("request", watchPreview);
  await team.getByRole("link",{name:"View as client",exact:true}).click();
  await team.waitForURL(`${base}/workspace-preview/${CLIENT_A}`);
  const previewNav = team.getByRole("navigation",{name:"Compass Connect"});
  await team.getByText("Read-only preview",{exact:true}).waitFor();
  await team.locator('[data-connect-v2-ui="true"]').waitFor();
  assert.deepEqual(await previewNav.getByRole("button").allTextContents(),["Dashboard","Leads3","Pipeline","Marketing"]);
  await team.getByRole("region",{name:"Monthly performance"}).waitFor();
  await team.getByRole("button",{name:/Review [0-9]+ in Pipeline/}).click();
  const previewSwitch=team.getByRole("switch",{name:/Needs Attention/});
  assert.equal(await previewSwitch.getAttribute("aria-checked"),"true");
  await previewSwitch.click();
  assert.equal(await team.locator('[data-opportunity][draggable=true]').count(),0);
  assert.equal(await team.getByRole("button",{name:/^Update /}).count(),0);
  await previewNav.getByText("Pipeline").click();
  await team.getByRole("region",{name:"Lead pipeline"}).waitFor();
  await previewNav.getByText("Marketing").click();
  await team.getByRole("region",{name:"Website performance"}).getByText("a.example.test",{exact:true}).waitFor();
  await team.getByRole("link",{name:/Published safety guide/}).waitFor();
  assert.doesNotMatch(await team.getByRole("region",{name:"Website performance"}).innerText(), /keyword|ranking|organic top|maps top/i);
  await team.setViewportSize({width:390,height:844});
  await previewNav.getByText("Leads",{exact:false}).click();
  await team.getByText("3 matching",{exact:true}).waitFor();
  const repeats=team.getByRole("button",{name:/Repeat contacts/});
  await repeats.click();
  await team.getByText("2 matching",{exact:true}).waitFor();
  await team.locator('a[href*="&tool=sms"]').first().click();
  await team.getByRole("region",{name:"Original inquiry"}).waitFor();
  assert.equal(await team.getByRole("button",{name:"Text message",exact:true}).getAttribute("aria-pressed"),"true");
  await team.getByRole("link",{name:/Back to 2 leads/}).click();
  await team.getByText("2 matching",{exact:true}).waitFor();
  await repeats.click();
  await team.locator(`a[href="/workspace-preview/${CLIENT_A}?lead=${first.inquiry_id}"]`).first().click();
  await team.getByRole("heading",{name:"Inbox",exact:true}).waitFor();
  for (const name of ["Save source","Schedule follow-up"]) {
    assert.ok(await team.getByRole("button",{name,exact:true}).isDisabled());
  }
  assert.ok(await team.getByLabel("Sales stage").isDisabled());
  assert.equal(await team.locator('a[href^="mailto:"],a[href^="tel:"],textarea:enabled').count(),0);
  await team.getByRole("button",{name:"Text message",exact:true}).click();
  await team.waitForLoadState("networkidle");
  assert.equal(await team.locator("textarea:enabled").count(),0);
  assert.equal(await team.getByRole("button",{name:"Add note"}).count(),0);
  assert.equal(await team.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  assert.deepEqual(previewWrites,[]);
  team.off("request",watchPreview);
  await team.getByRole("link",{name:/Back to CRM/}).click();
  await team.waitForURL(`${base}/clients/${CLIENT_A}`);
  ok("Admin preview: live Connect navigation and read-only lead controls, no messaging or writes");

  for (const width of [390,1440]) {
    await portal.setViewportSize({width,height:844});
    await portal.goto(`${base}/portal/inquiries`, { waitUntil:"networkidle" });
    const nav=portal.getByRole("navigation",{name:"Compass Connect"});
    await nav.waitFor();
    await portal.locator('[data-connect-v2-ui="true"]').waitFor();
    assert.ok((await nav.getByRole("button").evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().height))).every(height=>height>=44),"opted-in Connect nav targets are touch-sized");
    assert.ok(await portal.locator("[data-connect-v2-heading] h1").evaluate(heading=>parseFloat(getComputedStyle(heading).fontSize)>=32),"opted-in heading is readable");
    assert.deepEqual(await nav.getByRole("button").allTextContents(),["Dashboard","Leads3","Pipeline","Marketing"]);
    await portal.getByRole("region",{name:"Monthly performance"}).waitFor();
    const monthly = portal.getByRole("region",{name:"Monthly performance"});
    await monthly.getByText("Forms by website",{exact:true}).waitFor();
    assert.equal(await portal.getByRole("region",{name:"Scheduled follow-ups"}).count(),0);
    assert.equal(await portal.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await shot(portal,"connect-dashboard-"+width);
    await monthly.getByRole("button",{name:/a[.]example[.]test/}).click();
    await portal.getByLabel("Search leads").waitFor();
    assert.equal(await portal.getByLabel("Filter by website").inputValue(),"a.example.test");
    await portal.getByText("3 matching",{exact:true}).waitFor();
    await nav.getByText("Dashboard").click();
    await monthly.getByRole("button",{name:"View pipeline",exact:true}).click();
    await portal.getByRole("region",{name:"Lead pipeline"}).waitFor();
    await nav.getByText("Dashboard").click();
    await portal.getByRole("button",{name:/View all leads/}).click();
    await portal.getByLabel("Search leads").waitFor();
    await nav.getByText("Pipeline").click();
    await portal.getByRole("region",{name:"Lead pipeline"}).waitFor();
    const attention=portal.getByRole("switch",{name:/Needs Attention/});
    await attention.click();
    await portal.getByText(/Overdue first/).waitFor();
    assert.equal(await portal.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await attention.click();
    await portal.getByLabel("Search pipeline").fill("Casey Neighbor");
    await portal.locator("[data-opportunity]").first().waitFor();
    assert.equal(await portal.locator("[data-opportunity]").count(),1);
    await portal.getByLabel("Search pipeline").fill("");
    await nav.getByText("Marketing").click();
    const sitesReport=portal.getByRole("region",{name:"Website performance"});
    await sitesReport.getByText("a.example.test",{exact:true}).waitFor();
    await portal.getByRole("region",{name:"Facebook",exact:true}).waitFor();
    assert.doesNotMatch(await portal.getByRole("region",{name:"Website performance"}).innerText(), /keyword|ranking|organic top|maps top/i);
    await portal.getByRole("region",{name:"Google Business Profile",exact:true}).waitFor();
    await portal.getByRole("button",{name:"Sales & ROI",exact:true}).click();
    await portal.getByText(/Waiting for booked revenue/).waitFor();
    await portal.getByRole("button",{name:"Contact method",exact:true}).click();
    await portal.getByRole("button",{name:"Overview",exact:true}).click();
    await sitesReport.getByRole("button",{name:/Published articles/}).first().click();
    await portal.getByRole("region",{name:"Published work"}).waitFor();
    assert.equal(await portal.getByLabel("All publication dates").isChecked(),true);
    await shot(portal,"connect-marketing-"+width);
    await portal.getByRole("link",{name:/Published safety guide/}).waitFor();
    assert.equal(await portal.getByRole("link",{name:"Billing",exact:true}).count(),0);
    assert.equal(await portal.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
    await portal.goto(`${base}/portal/inquiries?lead=${first.inquiry_id}`,{waitUntil:"networkidle"});
    await portal.getByRole("heading",{name:"Inbox",exact:true}).waitFor();
    await portal.getByRole("button",{name:"Text message",exact:true}).waitFor();
    await portal.goto(`${base}/portal/billing`,{waitUntil:"networkidle"});
    assert.ok(portal.url().endsWith("/portal/inquiries"));
  }
  ok("Connect pilot: dashboard, leads, pipeline, published links and lead inbox on mobile and desktop");
  // Exercise the pilot server action, actual persisted data and mobile reminders.
  await portal.setViewportSize({width:390,height:844});
  activityLead=first.inquiry_id;
  await portal.goto(`http://localhost:${port}/portal/inquiries?lead=${first.inquiry_id}`,{waitUntil:"networkidle"});
  const follow=portal.getByRole("region",{name:"Lead follow-up",exact:true});
  const activity=portal.getByRole("region",{name:"Lead activity"});
  const pilotNav=portal.getByRole("navigation",{name:"Compass Connect"});
  for (const label of ["Incoming call","Incoming text","Incoming email"])
    await activity.getByText(label,{exact:true}).waitFor({timeout:15000});
  assert.doesNotMatch(await activity.innerText(),/Private SMS|Private email/);
  await follow.getByLabel("Next step").fill("Confirm training dates");
  await follow.getByLabel("Due date (Central)").fill("2024-06-20");
  await follow.getByRole("button",{name:"Schedule follow-up"}).click();
  await follow.getByRole("button",{name:"Reschedule"}).waitFor();
  await portal.reload({waitUntil:"networkidle"});
  assert.equal(await follow.getByLabel("Next step").inputValue(),"Confirm training dates");
  await activity.getByText("Follow-up scheduled",{exact:true}).waitFor();
  await follow.getByLabel("Due date (Central)").fill("2024-06-21");
  await follow.getByRole("button",{name:"Reschedule"}).click();
  await activity.getByText("Follow-up rescheduled",{exact:true}).waitFor();
  await pilotNav.getByText("Dashboard").click();
  const queue=portal.getByRole("region",{name:"Scheduled follow-ups"});
  await queue.getByText("1 overdue",{exact:true}).waitFor();
  await queue.getByText("Confirm training dates").click();
  await follow.getByRole("button",{name:"Mark complete"}).click();
  await activity.getByText("Follow-up completed",{exact:true}).waitFor();
  await portal.reload({waitUntil:"networkidle"});
  await follow.getByRole("button",{name:"Schedule follow-up"}).waitFor();
  await pilotNav.getByText("Dashboard").click();
  await portal.getByText("No follow-ups scheduled",{exact:true}).waitFor();
  assert.equal(await queue.count(),0);
  ok("Connect persists scheduling, rescheduling, completion, activity and dashboard state");

  await portal.goto(`http://localhost:${port}/portal/inquiries?lead=${first.inquiry_id}`,{waitUntil:"networkidle"});
  const sourcePane=portal.getByRole("region",{name:"Lead source"});
  await sourcePane.getByLabel("How did they find you?").selectOption("referral");
  await sourcePane.getByLabel("How do you know?").selectOption("reported");
  await sourcePane.getByRole("button",{name:"Save source"}).click();
  await activity.getByText("Source review",{exact:true}).first().waitFor({timeout:12000});
  await portal.reload({waitUntil:"networkidle"});
  assert.equal(await sourcePane.getByLabel("How did they find you?").inputValue(),"referral");
  const sales=portal.getByRole("region",{name:"Lead sales"});
  const stage=sales.getByLabel("Sales stage");
  const saveSale=async(label)=>{
    await sales.getByRole("button",{name:/Save sales|Reopen lead/}).click();
    await activity.getByText("Sales · "+label,{exact:true}).first().waitFor({timeout:12000});
  };
  await follow.getByLabel("Next step").fill("Check agreement");
  await follow.getByLabel("Due date (Central)").fill("2024-06-20");
  await follow.getByRole("button",{name:"Schedule follow-up"}).click();
  await follow.getByRole("button",{name:"Reschedule"}).waitFor();
  await stage.selectOption("estimate");
  await sales.getByLabel("Estimate ($)").fill("1,500.00");
  await saveSale("Estimate sent");
  await stage.selectOption("won");
  await sales.getByLabel("Agreed amount ($)").fill("1250.50");
  await saveSale("Won");
  await portal.reload({waitUntil:"networkidle"});
  assert.equal(await stage.inputValue(),"won");
  assert.equal(await sales.getByLabel("Agreed amount ($)").inputValue(),"1250.50");
  await pilotNav.getByText("Dashboard").click();
  await portal.getByText("No follow-ups scheduled",{exact:true}).waitFor();
  assert.equal(await queue.count(),0);
  const performance=portal.getByRole("region",{name:"Monthly performance"});
  const totalBooked=performance.getByRole("paragraph").filter({hasText:/^\$/});
  assert.equal(await totalBooked.innerText(),"$1,250.50");
  const bySource=portal.getByRole("region",{name:"Revenue by source"});
  await bySource.getByText("Referral",{exact:true}).waitFor();
  await bySource.getByText("$1,250.50",{exact:true}).first().waitFor();
  await bySource.getByRole("button",{name:"How they reached you"}).click();
  await bySource.getByText("$1,250.50",{exact:true}).first().waitFor();
  assert.equal(await portal.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await performance.getByText("View booked work",{exact:true}).click();
  assert.equal(await performance.getByRole("link").locator("strong").innerText(),"$1,250.50");
  await pilotNav.getByText("Pipeline").click();
  const salesBoard=portal.getByRole("region",{name:"Lead pipeline"});
  assert.equal(await portal.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await salesBoard.getByRole("link").filter({hasText:"$1,250.50"}).click();
  await stage.selectOption("contacted");
  await saveSale("Contacted");
  await follow.getByRole("button",{name:"Reschedule"}).waitFor();
  await stage.selectOption("lost");
  await sales.getByLabel("Reason lost").fill("Rescheduled for next year");
  await saveSale("Lost");
  await pilotNav.getByText("Dashboard").click();
  await performance.getByText(/No wins recorded for/).waitFor();
  assert.equal(await totalBooked.count(),0);
  ok("Connect sales persists estimates and wins, reconciles bookings, restores reminders on reopening and records a loss");

  await portal.setViewportSize({width:1440,height:960});
  await pilotNav.getByText("Pipeline").click();
  const demoCard=salesBoard.getByRole("article").filter({hasText:"Casey Neighbor"});
  await demoCard.dragTo(salesBoard.getByRole("region",{name:"Estimate sent",exact:true}));
  const modal=portal.getByRole("dialog",{name:"Update opportunity"});
  assert.equal(await modal.getByLabel("Sales stage").inputValue(),"estimate");
  await modal.getByRole("button",{name:"Close editor"}).click();
  await salesBoard.getByRole("region",{name:"New",exact:true}).getByText("Casey Neighbor").waitFor();
  await demoCard.getByRole("button",{name:"Update Casey Neighbor"}).click();
  await modal.getByLabel("Sales stage").selectOption("estimate");
  await modal.getByLabel("Estimate ($)").fill("2800");
  await modal.getByRole("button",{name:"Save sales"}).click();
  await modal.waitFor({state:"hidden"});
  await salesBoard.getByRole("region",{name:"Pipeline totals"}).getByText("$2,800.00").waitFor();
  await pilotNav.getByText("Dashboard").click();
  await portal.getByRole("button",{name:/Review [0-9]+ in Pipeline/}).click();
  await demoCard.getByRole("button",{name:"Update Casey Neighbor"}).click();
  await modal.getByLabel("Next step").fill("Check training date");
  await modal.getByLabel("Due date (Central)").fill("2090-01-05");
  await modal.getByRole("button",{name:"Schedule follow-up"}).click();
  await modal.waitFor({state:"hidden"});
  await demoCard.waitFor({state:"hidden"});
  await salesBoard.getByRole("region",{name:"Pipeline totals"}).getByText("$2,800.00").waitFor();
  await salesBoard.getByRole("switch",{name:/Needs Attention/}).click();
  await demoCard.waitFor();
  ok("Pipeline confirms drag changes, saves estimates and clears attention after a future reminder");
  // Add old rows only inside the disposable database, with no intake calls.
  sql(`insert into inquiries(client_id,source_id,submission_id,name,message,submitted_at,received_at,payload_sha256)
    select client_id,id,'old-test-'||n,'Archive contact '||n,'Past request',
      '2020-01-01'::date-n,'2020-01-01'::date-n,repeat('0',64)
    from inquiry_sources cross join generate_series(1,205) n where source_key='sandbox-a-website'`);
  await portal.goto(`${base}/portal/inquiries`,{waitUntil:"networkidle"});
  await pilotNav.getByText("Leads").click();
  const pages=portal.getByRole("navigation",{name:"Lead pages"});
  await pages.getByRole("button",{name:"Next"}).click();
  await pages.getByText("2 of 9").waitFor();
  await portal.getByLabel("Search leads").fill("Archive contact 205");
  await portal.getByRole("link",{name:/^Archive contact 205/}).click();
  await portal.getByRole("heading",{name:"Archive contact 205",exact:true}).waitFor();
  assert.equal(await activity.getByText("Follow-up completed",{exact:true}).count(),0);
  ok("Connect opens a matching record older than the latest 200 without leaking another lead's history");
  assert.equal(twilio.sent.length, 0, "no text was sent");
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpected, []);
  console.log(`crm-lite UI: ${checks.length} checks passed`);
} catch (e) {
  console.error(logs);
  throw e;
} finally {
  await browser?.close();
  app.kill();
  gateway.close();
}
process.exit(0);
