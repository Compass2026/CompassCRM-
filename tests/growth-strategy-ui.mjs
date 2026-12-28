// Browser acceptance check for Navigator Growth Strategy. Run by
// scripts/test-tasks-ui.sh, which provides a real Postgres replay behind
// PostgREST (PGRST_URL, JWT_SECRET) and a psql command (PSQL). This file adds
// a stand-in for Supabase Auth's /user endpoint, runs `next dev` against it
// and drives Chrome. Fictional data only; nothing leaves the machine.
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const { PGRST_URL, JWT_SECRET, PSQL } = process.env;
assert.ok(PGRST_URL && JWT_SECRET && PSQL, "run through scripts/test-tasks-ui.sh");
const SHOTS = process.env.SCREENSHOTS ?? null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const TEAM = { id: "00000000-0000-4000-a000-000000000001", email: "sandbox-team@compassmarketing.ai" };
const PORTAL = { id: "00000000-0000-4000-a000-000000000011", email: "portal-a@example.test" };
const MEMBER = { id: "00000000-0000-4000-a000-000000000002", email: "jess@compassmarketing.ai" };
const users = new Map([TEAM, PORTAL, MEMBER].map((u) => [u.id, u]));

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
const tokenFor = (u) => sign({ sub: u.id, role: "authenticated", aud: "authenticated", email: u.email, exp: exp() });

const sql = (q) => execFileSync("/bin/sh", ["-c", `${PSQL} -c "$Q"`], { env: { ...process.env, Q: q } }).toString().trim();

// Supabase's gateway, reduced to what the app calls: /auth/v1/user and /rest/v1.
const unexpected = [];
const gateway = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  if (url.pathname === "/auth/v1/user") {
    const claims = verify(bearer);
    const u = claims?.sub && users.get(claims.sub);
    res.writeHead(u ? 200 : 401, { "content-type": "application/json" });
    return res.end(JSON.stringify(u ? { ...u, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-09-01T00:00:00Z" } : { message: "invalid JWT" }));
  }
  if (url.pathname.startsWith("/rest/v1/")) {
    const body = [];
    for await (const c of req) body.push(c);
    const headers = {};
    for (const k of ["authorization", "content-type", "prefer", "accept", "range", "accept-profile", "content-profile"]) {
      if (req.headers[k]) headers[k] = req.headers[k];
    }
    const upstream = await fetch(`${PGRST_URL}${url.pathname.slice(8)}${url.search}`, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(body),
    });
    const out = Buffer.from(await upstream.arrayBuffer());
    if (url.pathname.includes("client_growth_strategy") && upstream.status>=400) console.log("Sandbox strategy API refusal",req.method,url.pathname,upstream.status,out.toString().slice(0,1000));
    const h = {};
    for (const k of ["content-type", "content-range", "preference-applied", "location"]) {
      const v = upstream.headers.get(k);
      if (v) h[k] = v;
    }
    res.writeHead(upstream.status, h);
    return res.end(out);
  }
  unexpected.push(`${req.method} ${url.pathname}`);
  res.writeHead(404).end();
});
await new Promise((r) => gateway.listen(0, "127.0.0.1", r));
const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;

const port = Number(process.env.TASKS_UI_PORT ?? 3418);
const base = `http://127.0.0.1:${port}`;
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
  env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: gatewayUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey, NEXT_TELEMETRY_DISABLED: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
app.stdout.on("data", (c) => { logs = (logs + c).slice(-8000); });
app.stderr.on("data", (c) => { logs = (logs + c).slice(-8000); });

async function contextFor(browser, user, viewport) {
  const context = await browser.newContext({ viewport });
  const session = { access_token: tokenFor(user), refresh_token: "local", expires_at: exp(), expires_in: 3600, token_type: "bearer", user: { ...user, aud: "authenticated" } };
  await context.addCookies([{ name: "sb-127-auth-token", value: `base64-${b64(session)}`, domain: "127.0.0.1", path: "/" }]);
  return context;
}

async function until(fn, label, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out: ${label}`);
}


let browser;
const A="00000000-0000-4000-b000-00000000000a", B="00000000-0000-4000-b000-00000000000b";
const route = id => base+"/clients/"+id+"/growth-strategy?quarter=2027-01-01";
try {
  for(let i=0;i<120;i++){
    if(app.exitCode!==null) throw new Error(logs);
    try {await fetch(base+"/login");break;} catch {await new Promise(r=>setTimeout(r,500));}
  }
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH,args:["--no-sandbox","--disable-dev-shm-usage"]}:{channel:"chrome"})});
  const ctx=await contextFor(browser,TEAM,{width:1280,height:900});
  const page=await ctx.newPage(), errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base+"/clients/"+A,{waitUntil:"networkidle"});
  await page.getByRole("link",{name:"Growth Strategy",exact:true}).click();
  await page.getByRole("heading",{name:"Growth Strategy",exact:true}).waitFor();
  assert.equal(await page.getByRole("link",{name:"Progress",exact:true}).getAttribute("aria-current"),null);
  await page.goto(route(A),{waitUntil:"networkidle"});
  assert.equal(await page.getByRole("combobox",{name:"Planning quarter"}).inputValue(),"2027-01-01");
  assert.ok(await page.getByText("No recorded plan",{exact:true}).isVisible());
  const f=page.locator("[data-growth-strategy-form]");
  await f.getByLabel("Source plan or research link (HTTPS)",{exact:true}).fill("https://docs.example.test/plan");
  await f.getByLabel("Quarterly goal",{exact:true}).fill("Synthetic A commercial strategy");
  await f.getByLabel("Research and evidence",{exact:true}).fill("Competitor research hypothesis");
  await f.getByLabel("January campaign",{exact:true}).fill("Commercial spaces ready for business");
  await f.getByLabel("February campaign",{exact:true}).fill("Premium residential transformations");
  await f.getByLabel("March campaign",{exact:true}).fill("Scale the measured winner");
  await f.getByLabel("Measurement plan",{exact:true}).fill("Verify qualified leads and CRM source");
  await f.getByLabel("Decisions and approvals",{exact:true}).fill("Client approval and paid spend pending");
  await f.getByRole("button",{name:"Save internal draft revision"}).click();
  await page.waitForURL(/saved=1/);
  assert.ok(await page.getByText("Internal draft · v1",{exact:true}).isVisible());
  assert.equal(sql("select revision||':'||recorded_by from client_growth_strategy_revisions where client_id='"+A+"'"),"1:"+TEAM.id);
  assert.ok(await page.getByRole("link",{name:"Open source plan ↗"}).isVisible());
  if(SHOTS) await page.screenshot({path:SHOTS+"/01-strategy-desktop.png",fullPage:true});
  await page.getByText("Revise draft",{exact:true}).click();
  await page.locator("[data-growth-strategy-form]").getByLabel("Quarterly goal",{exact:true}).fill("Revised A strategy");
  await page.locator("[data-growth-strategy-form]").getByRole("button",{name:"Save internal draft revision"}).click();
  await page.waitForURL(/saved=2/);
  assert.equal(sql("select count(*) from client_growth_strategy_revisions where client_id='"+A+"'"),"2");
  await page.goto(route(A)+"&revision=1",{waitUntil:"networkidle"});
  assert.ok(await page.getByText("Synthetic A commercial strategy",{exact:true}).isVisible());
  assert.equal(await page.locator("[data-growth-strategy-form]").count(),0);
  await page.goto(route(B),{waitUntil:"networkidle"});
  assert.ok(await page.getByText("No recorded plan",{exact:true}).isVisible());
  assert.equal(await page.getByText("Synthetic A commercial strategy",{exact:true}).count(),0);
  await page.goto(route(A),{waitUntil:"networkidle"});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
  if(SHOTS) await page.screenshot({path:SHOTS+"/02-strategy-mobile.png",fullPage:true});
  const portal=await contextFor(browser,PORTAL,{width:1280,height:900});
  const pp=await portal.newPage();
  await pp.goto(route(A),{waitUntil:"networkidle"});
  assert.ok(!new URL(pp.url()).pathname.includes("growth-strategy"));
  assert.equal(await pp.getByText("Revised A strategy",{exact:true}).count(),0);
  const headers={apikey:anonKey,authorization:"Bearer "+tokenFor(PORTAL),"content-type":"application/json"};
  const read=await fetch(gatewayUrl+"/rest/v1/client_growth_strategy_revisions?select=*",{headers});
  assert.deepEqual(await read.json(),[]);
  const put=await fetch(gatewayUrl+"/rest/v1/client_growth_strategy_revisions",{method:"POST",headers,body:JSON.stringify({client_id:A,quarter_start:"2027-01-01",revision:3,source_url:"https://example.test",goal:"Forbidden",research_notes:"No",month_one:"No",month_two:"No",month_three:"No",measure_plan:"No",decision_notes:"No"})});
  assert.ok(put.status>=400);
  await portal.close();
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  console.log("Growth Strategy client-tab, revision, responsive, source-link, client and portal isolation checks passed.");
} catch (e) {
  console.error(logs); throw e;
} finally {
  await browser?.close();
  app.kill("SIGTERM");
  gateway.closeAllConnections();
  await new Promise(r=>gateway.close(r));
}
