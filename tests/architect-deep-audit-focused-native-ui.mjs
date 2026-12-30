// Browser acceptance check for the Compass Sales. Run by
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
    if (url.pathname.includes("compass_sales") && upstream.status>=400) console.log("Sandbox sales API refusal",req.method,url.pathname,upstream.status,out.toString().slice(0,1000));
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


let browser;
try {
  for(let i=0;i<120;i++){if(app.exitCode!==null)throw new Error(logs);try{await fetch(base+"/login");break;}catch{await new Promise(r=>setTimeout(r,500));}}
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH,args:["--no-sandbox"]}:{channel:"chrome"})});
  const today=sql("select (now() at time zone 'America/Chicago')::date");
  const end=sql("select ((now() at time zone 'America/Chicago')::date-1)::date");
  const start=sql("select ((now() at time zone 'America/Chicago')::date-28)::date");
  const headers={apikey:anonKey,authorization:"Bearer "+tokenFor(TEAM),"content-type":"application/json",prefer:"return=representation"};
  const fixture={name:"Synthetic Scorecard",industry:"HVAC",city:"Wichita",state:"KS",website_url:"https://scorecard.example.test",source_url:"https://scorecard.example.test",researched_on:today,evidence_note:"Synthetic fixture.",next_action:"Review audit",last_change_note:"Initial synthetic fixture",architect_status:"draft",architect_date:today,architect_summary:"Synthetic public review only. 30d Verify listing. 60d publish helpful page. 90d measure progress.",architect_result_url:"https://scorecard.example.test/audit",architect_cadence:{social:{count:8,start,end,source:"https://scorecard.example.test/social",complete:true},blog:{count:0,start,end,source:"https://scorecard.example.test/blog",complete:true}},architect_website_review:{asOf:today,source:"https://scorecard.example.test",scope:"Fictional sampled desktop only",scores:Object.fromEntries(["clarity","visual","navigation","services","localProof","trust","metadata","semantics","conversion","freshness"].map((key,i)=>[key,[8,8,8,7,8,8,10,4,9,2][i]]))}};
  const res=await fetch(gatewayUrl+"/rest/v1/compass_sales_prospects",{method:"POST",headers,body:JSON.stringify(fixture)});
  assert.ok(res.ok,await res.clone().text());
  const scoreId=(await res.json())[0].id;
  const ctx=await contextFor(browser,TEAM,{width:390,height:844});
  const page=await ctx.newPage();
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base+"/sales/"+scoreId,{waitUntil:"networkidle"});
  await page.getByText("72/100 · C",{exact:true}).waitFor();
  await page.getByRole("link",{name:/Open Compass Zero Day Audit/}).click();
  await page.waitForURL(/\/deep-audit$/);
  await page.getByRole("heading",{name:/Evidence coverage · 0 of 58 recorded/}).waitFor();
  assert.equal(await page.locator("[data-deep-check]").count(),58);
  assert.equal(await page.locator("[data-audit-group]").count(),10);
  assert.equal(await page.locator("[data-visibility-platform]").count(),8);
  assert.ok(await page.getByText("Verify listing.",{exact:true}).isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByText("2. Crawl & indexability",{exact:false}).click();
  await page.getByRole("heading",{name:"robots.txt",exact:true}).waitFor();
  await page.getByText("Record or revise an evidence finding",{exact:true}).click();
  await page.getByLabel("Audit check",{exact:true}).selectOption("robots");
  await page.getByLabel("Evidence status",{exact:true}).selectOption("mixed");
  await page.getByLabel("Observation date",{exact:true}).fill(today);
  await page.getByLabel("Public source URL",{exact:true}).fill("https://scorecard.example.test/robots.txt");
  await page.getByLabel("Actual observation",{exact:true}).fill("Synthetic fixture robots directive; no live crawl.");
  await page.getByLabel("Scope and limits",{exact:true}).fill("Synthetic single file only; does not prove indexing.");
  await page.getByLabel("Corrective action / next step",{exact:true}).fill("Check synthetic index directives separately.");
  await page.getByLabel("Change note",{exact:true}).fill("Reviewed synthetic robots evidence.");
  await page.getByRole("button",{name:"Save one evidence check"}).click();
  await page.waitForURL(/\/deep-audit\?saved=1#robots/);
  await page.getByRole("heading",{name:/Evidence coverage · 1 of 58 recorded/}).waitFor();
  if(!(await page.locator("#robots").isVisible()))await page.getByText("2. Crawl & indexability",{exact:false}).click();
  assert.ok(await page.getByText("Synthetic fixture robots directive; no live crawl.",{exact:false}).isVisible());
  assert.equal(await page.locator("#robots a").getAttribute("href"),"https://scorecard.example.test/robots.txt");
  assert.equal(sql("select stage || ':' || conflict_status || ':' || revision from compass_sales_prospects where id='"+scoreId+"'"),"discovered:unchecked:2");
  assert.equal(sql("select architect_deep_audit->'robots'->>'status' from compass_sales_prospects where id='"+scoreId+"'"),"mixed");
  assert.equal(sql("select snapshot->'architect_deep_audit'->'robots'->>'status' from compass_sales_history where prospect_id='"+scoreId+"' and revision=2"),"mixed");
  await page.getByText("Record or revise an evidence finding",{exact:true}).click();
  await page.getByLabel("Audit check",{exact:true}).selectOption("apple_maps");
  await page.getByLabel("Evidence status",{exact:true}).selectOption("mixed");
  await page.getByLabel("Observation date",{exact:true}).fill(today);
  await page.getByLabel("Public source URL",{exact:true}).fill("https://scorecard.example.test/maps");
  await page.getByLabel("Actual observation",{exact:true}).fill("Synthetic listing confirmed only.");
  await page.getByLabel("Scope and limits",{exact:true}).fill("Synthetic business profile only; rank unknown.");
  await page.getByLabel("Corrective action / next step",{exact:true}).fill("Verify sampled map ranking separately.");
  await page.getByLabel("Observed presence",{exact:true}).selectOption("listing_verified");
  await page.getByLabel("Exact search query or AI prompt",{exact:true}).fill("Synthetic business");
  await page.getByLabel("Market or query location",{exact:true}).fill("Wichita KS");
  await page.getByLabel("Device, surface or AI model/mode",{exact:true}).fill("Synthetic Apple Maps mobile");
  assert.equal(await page.getByLabel("Actually observed rank (1–1000)",{exact:true}).count(),0);
  await page.getByLabel("Change note",{exact:true}).fill("Recorded synthetic listing without rank.");
  await page.getByRole("button",{name:"Save one evidence check"}).click();
  await page.waitForURL(/\/deep-audit\?saved=1#apple_maps/);
  await page.locator("[data-visibility-platform]").filter({hasText:"Apple Maps"}).getByText("Listing verified · rank unverified",{exact:true}).waitFor();
  await page.getByRole("heading",{name:/Evidence coverage · 2 of 58 recorded/}).waitFor();
  assert.equal(sql("select architect_deep_audit->'apple_maps'->'visibility'->>'kind' from compass_sales_prospects where id='"+scoreId+"'"),"listing_verified");
  assert.equal(sql("select architect_deep_audit->'robots'->>'status' from compass_sales_prospects where id='"+scoreId+"'"),"mixed");

  for(const [key,presence,query,environment,rank,citation] of [
    ["google_organic","ranked","synthetic HVAC","Synthetic desktop",3,null],
    ["chatgpt","mentioned","synthetic AI prompt","Synthetic model and browse mode",null,"https://scorecard.example.test/cited"]
  ]){
    await page.getByText("Record or revise an evidence finding",{exact:true}).click();
    await page.getByLabel("Audit check",{exact:true}).selectOption(key);
    await page.getByLabel("Evidence status",{exact:true}).selectOption("strong");
    await page.getByLabel("Observation date",{exact:true}).fill(today);
    await page.getByLabel("Public source URL",{exact:true}).fill("https://scorecard.example.test/"+key);
    await page.getByLabel("Actual observation",{exact:true}).fill("Fictional visibility example for "+key);
    await page.getByLabel("Scope and limits",{exact:true}).fill("Synthetic result only, no live ranking claim.");
    await page.getByLabel("Corrective action / next step",{exact:true}).fill("Maintain and recheck synthetic evidence.");
    await page.getByLabel("Observed presence",{exact:true}).selectOption(presence);
    await page.getByLabel("Exact search query or AI prompt",{exact:true}).fill(query);
    await page.getByLabel("Market or query location",{exact:true}).fill("Wichita KS");
    await page.getByLabel("Device, surface or AI model/mode",{exact:true}).fill(environment);
    if(rank!==null)await page.getByLabel("Actually observed rank (1–1000)",{exact:true}).fill(String(rank));
    else assert.equal(await page.getByLabel("Actually observed rank (1–1000)",{exact:true}).count(),0);
    if(citation)await page.getByLabel("Actual cited public URL (if present)",{exact:true}).fill(citation);
    await page.getByLabel("Change note",{exact:true}).fill("Synthetic result "+key);
    await page.getByRole("button",{name:"Save one evidence check"}).click();
    await page.waitForURL(new RegExp("/deep-audit\\?saved=1#"+key));
  }
  await page.locator("[data-visibility-platform]").filter({hasText:"Google organic"}).getByText("Observed #3",{exact:true}).waitFor();
  await page.locator("[data-visibility-platform]").filter({hasText:"ChatGPT"}).getByText("Mention observed",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-visibility-platform]").filter({hasText:"ChatGPT"}).getByRole("link",{name:"Cited URL",exact:true}).getAttribute("href"),"https://scorecard.example.test/cited");
  assert.equal(sql("select architect_deep_audit->'google_organic'->'visibility'->>'rank' from compass_sales_prospects where id='"+scoreId+"'"),"3");
  assert.equal(sql("select (architect_deep_audit->'chatgpt'->'visibility' ? 'rank')::text from compass_sales_prospects where id='"+scoreId+"'"),"false");
  await page.getByRole("heading",{name:/Evidence coverage · 4 of 58 recorded/}).waitFor();
  if(!(await page.locator("#robots").isVisible()))await page.getByText("2. Crawl & indexability",{exact:false}).click();
  await page.locator("#robots").getByText("Check synthetic index directives separately.",{exact:false}).waitFor();
  assert.equal(sql("select architect_deep_audit->'robots'->>'corrective_action' from compass_sales_prospects where id='"+scoreId+"'"),"Check synthetic index directives separately.");
  if(SHOTS)await page.screenshot({path:SHOTS+"/compass-zero-day-prospect-mobile.png",fullPage:true});
  await page.setViewportSize({width:1365,height:900});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(SHOTS)await page.screenshot({path:SHOTS+"/compass-zero-day-prospect.png",fullPage:true});
  for(const u of [MEMBER,PORTAL]){
    const other=await contextFor(browser,u,{width:1280,height:900});
    const op=await other.newPage();
    await op.goto(base+"/sales/"+scoreId+"/deep-audit",{waitUntil:"networkidle"});
    assert.ok(!new URL(op.url()).pathname.startsWith("/sales"),"Nonadmin denied deep audit");
    assert.equal(await op.locator("[data-deep-audit]").count(),0);
    await other.close();
  }
  await page.getByRole("link",{name:/Back to prospect scorecard/}).click();
  await page.getByText("72/100 · C",{exact:true}).waitFor();
  await page.getByText("40/100 · F",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-comparison-row]").count(),12);
  console.log("Deep audit native authenticated browser: 58 checks, 8 visibility surfaces, roadmap, mobile, actual one-check save, RLS isolation, preserved grades and revision history PASS.");


  // Canonical existing client entry, independent of prospect and portal data.
  const clientId="00000000-0000-4000-b000-00000000000a",otherClient="00000000-0000-4000-b000-00000000000b";
  const clientBase=base+"/clients/"+clientId;
  await page.goto(clientBase,{waitUntil:"networkidle"});
  await page.getByRole("link",{name:"Compass Zero Day Audit",exact:true}).click();
  await page.waitForURL(/\/visibility-audit$/);
  await page.getByText("Is your business pointing in the right direction?",{exact:true}).first().waitFor();
  assert.equal(await page.locator("[data-comparison-row]").count(),12);
  assert.ok(await page.getByText("No frozen baseline exists.",{exact:false}).isVisible());
  assert.ok(await page.getByText("0 recorded / 28 days",{exact:true}).count()>=2);
  await page.getByText("Record or revise an evidence finding",{exact:true}).click();
  const findingForm=page.getByText("Record or revise an evidence finding",{exact:true}).locator("..");
  await findingForm.getByLabel("Audit check",{exact:true}).selectOption("gsc");
  await findingForm.getByLabel("Evidence status",{exact:true}).selectOption("mixed");
  await findingForm.getByLabel("Observation date",{exact:true}).fill(today);
  await findingForm.getByLabel("Evidence source type",{exact:true}).selectOption("client_record");
  await findingForm.getByLabel("Same-client CRM path",{exact:true}).fill("/clients/"+clientId+"/growth");
  await findingForm.getByLabel("Actual observation",{exact:true}).fill("Synthetic authorized GSC evidence from same client.");
  await findingForm.getByLabel("Scope and limits",{exact:true}).fill("Fixture record only, no live owner metrics.");
  await findingForm.getByLabel("Corrective action / next step",{exact:true}).fill("Recheck authorized property.");
  await findingForm.getByLabel("Change note",{exact:true}).fill("Initial synthetic observation");
  await findingForm.getByRole("button",{name:"Save one evidence check"}).click();
  await page.waitForURL(/\/visibility-audit\?saved=1/);
  await page.getByText("Freeze first observed baseline",{exact:true}).waitFor();
  assert.equal(sql("select max(revision) from client_visibility_audit_revisions where client_id='"+clientId+"'"),"1");
  await page.getByText("Record sampled website grade",{exact:true}).click();
  const website=page.getByText("Record sampled website grade",{exact:true}).locator("..");
  await website.getByLabel("Website review date",{exact:true}).fill(today);
  await website.getByLabel("Website review source",{exact:true}).fill("https://a.example.test/");
  await website.getByLabel("Website review scope",{exact:true}).fill("Synthetic desktop sample only.");
  for(const name of ["Service and market clarity","Desktop design and brand","Navigation and sampled routes","Core service detail","Local proof","Public trust","Title, meta and canonical","Semantics and basic accessibility","Visible lead path","Current useful content"])await website.getByLabel(name+" (0–10)",{exact:true}).fill("7");
  await website.getByLabel("Change note",{exact:true}).fill("Synthetic website score");
  await website.getByRole("button",{name:"Save website observation"}).click();
  await page.getByText("70/100 · C",{exact:true}).waitFor();
  await page.getByText("Freeze first observed baseline",{exact:true}).click();
  const freeze=page.getByText("Freeze first observed baseline",{exact:true}).locator("..");
  await freeze.getByLabel(/Confirm current observed snapshot/).check();
  await freeze.getByLabel("Change note",{exact:true}).fill("Freeze first observed fixture snapshot.");
  await freeze.getByRole("button",{name:"Freeze observed baseline"}).click();
  await page.locator("[data-baseline-comparison]").waitFor();
  assert.equal(await page.locator("[data-baseline-grade]").innerText(),"70/100 · C");
  assert.equal(sql("select revision from client_visibility_audit_revisions where client_id='"+clientId+"' and kind='baseline'"),"3");
  await page.getByText("Record or revise an evidence finding",{exact:true}).click();
  const edit=page.getByText("Record or revise an evidence finding",{exact:true}).locator("..");
  await edit.getByLabel("Audit check",{exact:true}).selectOption("gsc");
  await edit.getByLabel("Actual observation",{exact:true}).fill("Synthetic later GSC observation.");
  await edit.getByLabel("Change note",{exact:true}).fill("Follow-up fixture evidence");
  await edit.getByRole("button",{name:"Save one evidence check"}).click();
  await page.getByText(/1 check\(s\) have changed recorded evidence/).waitFor();
  assert.equal(sql("select evidence->'gsc'->>'observation' from client_visibility_audit_revisions where client_id='"+clientId+"' and kind='baseline'"),"Synthetic authorized GSC evidence from same client.");
  assert.equal(sql("select evidence->'gsc'->>'observation' from client_visibility_audit_revisions where client_id='"+clientId+"' order by revision desc limit 1"),"Synthetic later GSC observation.");
  assert.equal(sql("select count(*) from client_visibility_audit_revisions where client_id='"+otherClient+"'"),"0");
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole("link",{name:/Open Compass Zero Day Audit deep review/}).click();
  await page.locator("[data-deep-audit]").waitFor();
  assert.equal(await page.locator("[data-deep-check]").count(),58);
  assert.equal(await page.locator("[data-visibility-platform]").count(),8);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByText("9. Paid visibility & attribution",{exact:false}).click();
  await page.locator("#gsc").getByRole("link",{name:"Open authorized client record",exact:true}).waitFor();
  assert.equal(await page.locator("#gsc a").getAttribute("href"),"/clients/"+clientId+"/growth");
  if(SHOTS)await page.screenshot({path:SHOTS+"/compass-zero-day-client-mobile.png",fullPage:true});
  await page.setViewportSize({width:1365,height:900});
  await page.evaluate(()=>window.scrollTo(0,0));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(SHOTS)await page.screenshot({path:SHOTS+"/compass-zero-day-client.png",fullPage:true});
  for(const u of [MEMBER,PORTAL]){
   const other=await contextFor(browser,u,{width:1280,height:900}),op=await other.newPage();
   await op.goto(clientBase+"/visibility-audit",{waitUntil:"networkidle"});
   assert.equal(await op.locator("[data-client-zero-day-audit]").count(),0);
   const h={apikey:anonKey,authorization:"Bearer "+tokenFor(u)};
   const r=await fetch(gatewayUrl+"/rest/v1/client_visibility_audit_revisions?select=revision",{headers:h});
   assert.deepEqual(await r.json(),[]);
   await other.close();
  }
  assert.equal(sql("select count(*) from compass_sales_prospects where name='Synthetic Scorecard'"),"1");
  console.log("Compass Zero Day client native PASS: canonical client scope, live receipt read, 58-check deep audit, exact same-client record source, frozen baseline and later immutable revisions, original prospect separate, member/portal denied.");
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  console.log("Focused deep audit test only; legacy Sales regression separately covered by the approved scorecard suite.");
} catch (e) {
  console.error(logs); throw e;
} finally {
  await browser?.close();
  app.kill("SIGTERM");
  gateway.closeAllConnections();
  await new Promise(r=>gateway.close(r));
}
