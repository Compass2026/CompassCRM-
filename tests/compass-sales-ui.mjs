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

async function until(fn, label, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out: ${label}`);
}

const orderedPipelineStages=["discovered","qualified","outreach_approved","contacted","responded","meeting_booked","proposal","won"];
async function checkPipeline(page,stage,expected,hold=null) {
  const pipeline=page.locator("[data-sales-pipeline]");
  await pipeline.waitFor();
  assert.deepEqual(await pipeline.locator("[data-pipeline-step]").evaluateAll(nodes=>nodes.map(n=>n.getAttribute("data-pipeline-step"))),orderedPipelineStages);
  assert.deepEqual(await pipeline.locator("[data-pipeline-step]").evaluateAll(nodes=>nodes.map(n=>n.getAttribute("data-step-state"))),expected);
  const marked=pipeline.locator('[aria-current="step"]');
  assert.equal(await marked.count(),1,"exactly one current saved stage or alternative outcome");
  if(stage==="lost") assert.equal(await marked.getAttribute("data-sales-pipeline-outcome"),"lost");
  else assert.equal(await marked.getAttribute("data-pipeline-step"),stage);
  assert.equal(await pipeline.getByRole("button").count(),0,"display only");
  assert.equal(await pipeline.getByRole("link").count(),0,"no alternate stage-change path");
  const holdNote=pipeline.locator("[data-sales-pipeline-hold]");
  assert.equal(await holdNote.count(),hold?1:0);
  if(hold) assert.match(await holdNote.innerText(),hold);
  return pipeline;
}
const activeStates=stage=>{
  const i=orderedPipelineStages.indexOf(stage);
  return orderedPipelineStages.map((_,n)=>n<i?"complete":n===i?"current":"upcoming");
};
const lostStates=last=>{
  const i=orderedPipelineStages.indexOf(last);
  return orderedPipelineStages.map((_,n)=>n<i?"complete":n===i?"last-reached":"not-reached");
};

// Visual contract is evaluated on the real authenticated isolated UI, not
// source-only styling. Screen captures contain fictional test data only.
async function verifyGameView(page,view,{capture=false}={}){
  const hero=page.locator('[data-game-view="'+view+'"]');
  await hero.waitFor();
  assert.equal(await page.locator(".compass-game-shell").count(),1,"agency-only theme is scoped");
  assert.equal(await hero.evaluate(node=>getComputedStyle(node).backgroundColor),"rgb(16, 43, 78)","shared navy hero");
  assert.equal(await hero.locator("h1").evaluate(node=>getComputedStyle(node).color),"rgb(255, 255, 255)","hero title high contrast");
  assert.ok(await hero.locator("h1").evaluate(node=>parseFloat(getComputedStyle(node).fontSize)>=32&&Number(getComputedStyle(node).fontWeight)>=800),"large bold title");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"theme has no horizontal page overflow");
  const actions=hero.locator(".game-action");
  if(await actions.count()){
    assert.ok(await actions.evaluateAll(nodes=>nodes.every(n=>n.getBoundingClientRect().height>=44)),"primary actions meet 44px target");
  }
  const count=page.locator(".game-stat-value,.game-stage-number");
  assert.ok(await count.count()>0,"real count surface present");
  assert.ok(await count.evaluateAll(nodes=>nodes.every(n=>parseFloat(getComputedStyle(n).fontSize)>=28)),"real counts have visual emphasis");
  if(capture&&SHOTS) await page.screenshot({path:SHOTS+"/game-"+view+"-"+page.viewportSize().width+".png",fullPage:true});
}
let browser;
try {
  for (let i=0;i<120;i++) {
    if(app.exitCode!==null) throw new Error(logs);
    try { await fetch(base+"/login");break; } catch { await new Promise(r=>setTimeout(r,500)); }
  }
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH,args:["--no-sandbox","--disable-dev-shm-usage"]}:{channel:"chrome"})});
  const ctx=await contextFor(browser,TEAM,{width:1280,height:900});
  const page=await ctx.newPage();
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base+"/sales",{waitUntil:"networkidle"});
  await page.getByRole("heading",{name:"Compass Sales",exact:true}).waitFor();
  assert.ok(await page.getByRole("link",{name:"Sales",exact:true}).isVisible());
  await verifyGameView(page,"sales",{capture:true});
  await page.setViewportSize({width:390,height:844});
  await verifyGameView(page,"sales",{capture:true});
  await page.setViewportSize({width:1280,height:900});
  // Internal three-app switcher: real signed-in admin, local route clicks,
  // mock external navigation so CI never sends data to the real Executive OS.
  const switcher=page.getByRole("navigation",{name:"Compass workspaces"});
  const executive=switcher.getByRole("link",{name:"Executive OS",exact:true});
  const crmLink=switcher.getByRole("link",{name:"Compass CRM",exact:true});
  const connect=switcher.getByRole("link",{name:"Compass Connect",exact:true});
  assert.equal(await switcher.getByRole("link").count(),3);
  assert.equal(await crmLink.getAttribute("aria-current"),"page");
  assert.equal(await executive.getAttribute("href"),"https://executive.compassmarketing.ai/today");
  assert.equal(await executive.getAttribute("referrerpolicy"),"no-referrer");
  assert.equal(await executive.getAttribute("target"),null);
  assert.equal(await connect.getAttribute("href"),"/connect-agency");
  const initialProspects=sql("select count(*) from compass_sales_prospects");
  const initialHistory=sql("select count(*) from compass_sales_history");
  await connect.click();
  await page.waitForURL(/\/connect-agency$/);
  await page.getByRole("heading",{name:"Compass Marketing",exact:true}).waitFor();
  assert.equal(await connect.getAttribute("aria-current"),"page");
  assert.equal(await crmLink.getAttribute("aria-current"),null);
  assert.equal(await switcher.locator('[aria-current="page"]').count(),1);
  assert.equal(await page.locator('a[href="/connect-demo"],a[href="/connect-baseline"]').count(),0,"unreleased demo and baseline links are not advertised");
  assert.equal(await page.locator("main form").count(),0,"the internal view has no mutation form");
  assert.equal(sql("select count(*) from compass_sales_prospects"),initialProspects);
  assert.equal(sql("select count(*) from compass_sales_history"),initialHistory);
  for(const size of [{width:1280,height:900},{width:390,height:844}]){
    await page.setViewportSize(size);
    assert.ok(await switcher.evaluate(n=>n.scrollWidth<=n.clientWidth),"switcher does not overflow");
    assert.ok(await switcher.getByRole("link").evaluateAll(nodes=>nodes.every(n=>n.getBoundingClientRect().height>=44)),"touch targets at least 44px");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"page does not overflow");
    if(SHOTS) await switcher.screenshot({path:SHOTS+"/workspace-switcher-"+size.width+".png"});
    await verifyGameView(page,"connect",{capture:true});
  }
  await page.setViewportSize({width:1280,height:900});
  await crmLink.click();
  await page.waitForURL(url=>url.pathname==="/");
  await page.getByRole("heading",{name:"Dashboard",exact:true}).waitFor();
  await verifyGameView(page,"dashboard",{capture:true});
  await page.setViewportSize({width:390,height:844});
  await verifyGameView(page,"dashboard",{capture:true});
  await page.setViewportSize({width:1280,height:900});
  assert.equal(await crmLink.getAttribute("aria-current"),"page");
  let executiveRequests=0;
  await ctx.route("https://executive.compassmarketing.ai/**",async route=>{
    if(!route.request().isNavigationRequest()) { await route.fulfill({status:204}); return; }
    executiveRequests++;
    assert.equal(route.request().url(),"https://executive.compassmarketing.ai/today");
    assert.equal(route.request().headers().referer,undefined,"cross-origin switch never forwards a referrer");
    assert.equal(route.request().headers().authorization,undefined,"no delegated token is forwarded");
    await route.fulfill({status:200,contentType:"text/html",body:"<h1>Synthetic destination</h1>"});
  });
  await executive.click();
  await page.waitForURL("https://executive.compassmarketing.ai/today");
  assert.equal(executiveRequests,1);
  await page.goto(base+"/sales",{waitUntil:"networkidle"});
  await page.getByRole("heading",{name:"Compass Sales",exact:true}).waitFor();
  // Compass Command shares the existing admin-only app navigation, and keeps
  // the living Google Doc as its canonical complete job-description source.
  const rosterUrl="https://docs.google.com/document/d/1wBy8AKYmcQKT6rsTFAABq3N96wFBWoWyFnRXkFJSUKE/edit";
  await page.getByRole("link",{name:"Command",exact:true}).click();
  await page.waitForURL(/\/command$/);
  await page.getByRole("heading",{name:"Specialist directory",exact:true}).waitFor();
  assert.equal(await page.getByRole("link",{name:"Command",exact:true}).getAttribute("aria-current"),"page");
  const roles=["Tyson","Scout","Architect","Harbor","Navigator","Forge","Beacon","Pulse","Vector","Relay","Bridge","Sentinel","Horizon","Scribe","Anchor","Steward","Coach"];
  assert.equal(await page.locator("[data-specialist]").count(),roles.length);
  const headingIds={"Tyson":"h.unjjyf439lw3","Scout":"h.gkikmfac8hsz","Architect":"h.9hl8i32uh8de","Harbor":"h.q1mzuu329qpj","Navigator":"h.gudwffvyj4nk","Forge":"h.ipf0qipaqr9a","Beacon":"h.dhb5qfx05yaz","Pulse":"h.a8wnwb243uo7","Vector":"h.rba3bsppyu56","Relay":"h.1gexs5ack3cx","Bridge":"h.su9s3vtrj6kz","Sentinel":"h.dp42nllxjzjw","Horizon":"h.a154kpxvdzj","Scribe":"h.k5x7xa44fujx","Anchor":"h.khsylvh04er6","Steward":"h.hmc6o9k6apme","Coach":"h.kyhfsj7jog5r"};
  for(const role of roles) {
    const card=page.locator(`[data-specialist="${role}"]`);
    const displayName=role==="Anchor"?"Jenny":role; // legacy key remains stable
    assert.equal(await card.getByRole("heading",{name:displayName,exact:true}).count(),1);
    assert.equal(await card.getByRole("link",{name:`Read ${displayName} in the master roster (opens Google Docs)`}).getAttribute("href"),rosterUrl+"#heading="+headingIds[role]);
  }
  assert.deepEqual(await page.locator("#support [data-specialist]").evaluateAll(cards=>cards.map(c=>c.dataset.specialist)),["Anchor","Steward","Coach"]);
  assert.equal(await page.getByRole("heading",{name:"Anchor",exact:true}).count(),0);
  assert.equal(await page.locator('[data-specialist="Anchor"]').getByText("Personal Executive Assistant",{exact:true}).count(),1);
  assert.equal(await page.getByRole("link",{name:"Open master roster ↗",exact:true}).getAttribute("href"),rosterUrl);
  assert.equal(await page.getByRole("link",{name:"Open Executive OS ↗",exact:true}).getAttribute("href"),"https://executive.compassmarketing.ai");
  assert.equal(await page.locator("#command-title").evaluate(e=>getComputedStyle(e).color),"rgb(255, 255, 255)","hero heading visible on dark background");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Command directory does not overflow desktop");
  if(SHOTS) await page.screenshot({path:SHOTS+"/command-desktop.png",fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Command directory does not overflow mobile");
  if(SHOTS) await page.screenshot({path:SHOTS+"/command-mobile.png",fullPage:true});
  await page.setViewportSize({width:1280,height:900});
  const noSession=await browser.newContext();
  try {
    const anonymous=await noSession.newPage();
    await anonymous.goto(base+"/command",{waitUntil:"networkidle"});
    assert.ok(!new URL(anonymous.url()).pathname.startsWith("/command"),"anonymous cannot access Command");
    assert.equal(await anonymous.locator("[data-specialist]").count(),0);
    assert.equal(await anonymous.getByRole("navigation",{name:"Compass workspaces"}).count(),0);
    await anonymous.goto(base+"/connect-agency",{waitUntil:"networkidle"});
    assert.ok(!new URL(anonymous.url()).pathname.startsWith("/connect-agency"));
    assert.equal(await anonymous.getByRole("navigation",{name:"Compass workspaces"}).count(),0);
    assert.equal(await anonymous.locator(".compass-game-shell").count(),0,"auth screen is not themed as an agency shell");
    assert.equal(await anonymous.getByRole("link",{name:"Command",exact:true}).count(),0);
  } finally { await noSession.close(); }
  await page.getByRole("link",{name:"Sales",exact:true}).click();
  await page.waitForURL(/\/sales$/);
  await page.getByRole("link",{name:"New prospect",exact:true}).click();
  await page.getByLabel(/Business name/).fill("Example Valley HVAC");
  await page.getByLabel(/Industry/).fill("HVAC");
  await page.getByLabel(/City \/ market/).fill("Wichita");
  await page.getByLabel(/State \/ region/).fill("KS");
  await page.getByLabel(/Official website/).fill("https://example-valley.test");
  await page.getByLabel(/Public discovery source/).fill("https://example-valley.test/services");
  await page.getByLabel(/Verified opportunity/).fill("Synthetic site has no estimate request; capacity unknown.");
  await page.getByLabel(/Next action \(required/).fill("Verify fit and conflict.");
  await page.getByLabel(/Intake note/).fill("Scout sourced synthetic record.");
  await page.getByRole("button",{name:"Add prospect"}).click();
  await page.waitForURL(/\/sales\/[0-9a-f-]{36}\?saved=1/);
  const id=new URL(page.url()).pathname.split("/").pop();
  assert.equal(sql("select stage || ':' || revision from compass_sales_prospects where id='"+id+"'"),"discovered:1");
  assert.ok(await page.getByText("Prospect saved. No outreach was sent.").isVisible());
  const discoveredPipeline=await checkPipeline(page,"discovered",activeStates("discovered"));
  if(SHOTS) await discoveredPipeline.screenshot({path:SHOTS+"/pipeline-discovered-desktop.png"});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"prospect detail does not overflow mobile");
  assert.ok(await discoveredPipeline.evaluate(e=>e.scrollWidth<=e.clientWidth),"mobile stages wrap without clipping");
  if(SHOTS) await discoveredPipeline.screenshot({path:SHOTS+"/pipeline-discovered-mobile.png"});
  await page.setViewportSize({width:1280,height:900});
  assert.equal(sql("select stage || ':' || revision from compass_sales_prospects where id='"+id+"'"),"discovered:1","viewing pipeline does not mutate record");
  await page.goto(base+"/sales",{waitUntil:"networkidle"});
  await page.locator("main").getByRole("link",{name:"Compass Connect",exact:true}).click();
  await page.waitForURL(/\/connect-agency$/);
  await page.getByRole("heading",{name:"Compass Marketing",exact:true}).waitFor();
  const original=page.getByRole("region",{name:"Agency next actions"}).getByRole("link",{name:/Example Valley HVAC/});
  assert.equal(await original.getAttribute("href"),"/sales/"+id);
  assert.equal(sql("select count(*) from compass_sales_prospects"),"1","internal view creates no copy");
  assert.equal(sql("select count(*) from compass_sales_history where prospect_id='"+id+"'"),"1");
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"internal agency Connect does not overflow mobile");
  await original.click();
  await page.waitForURL(new RegExp("/sales/"+id+"$"));
  await page.setViewportSize({width:1280,height:900});
  await page.getByLabel("Stage",{exact:true}).selectOption("qualified");
  await checkPipeline(page,"discovered",activeStates("discovered")); // unsaved choice cannot move the display
  await page.getByLabel(/Change note/).fill("Attempt lacking score");
  await page.getByRole("button",{name:"Save update"}).click();
  await page.getByRole("alert").filter({hasText:/score of at least 80/}).waitFor();
  assert.equal(sql("select revision from compass_sales_prospects where id='"+id+"'"),"1");
  await checkPipeline(page,"discovered",activeStates("discovered"));
  await page.getByLabel(/Fit score \/ 100/).fill("91");
  await page.getByLabel(/Fit score reasoning/).fill("Synthetic fixture supports fit.");
  await page.getByLabel("Conflict screening",{exact:true}).selectOption("clear");
  await page.getByLabel(/Conflict check basis/).fill("Synthetic existing account check clear.");
  await page.getByLabel("Business email",{exact:true}).fill("info@example-valley.test");
  await page.getByLabel(/Public contact source/).fill("https://example-valley.test/contact");
  await page.getByLabel(/Change note/).fill("Verified qualification and public contact.");
  await page.getByRole("button",{name:"Save update"}).click();
  await until(()=>sql("select stage || ':' || revision from compass_sales_prospects where id='"+id+"'")==="qualified:2","qualified persisted");
  await page.reload({waitUntil:"networkidle"});
  const qualifiedPipeline=await checkPipeline(page,"qualified",activeStates("qualified"));
  if(SHOTS) await qualifiedPipeline.screenshot({path:SHOTS+"/pipeline-qualified-desktop.png"});
  await page.getByLabel("Architect audit status",{exact:true}).selectOption("ready_for_sales");
  await page.getByLabel("Audit check date",{exact:true}).fill(sql("select (now() at time zone 'America/Chicago')::date"));
  await page.getByLabel(/Architect audit summary/).fill("Synthetic footprint review and 90-day direction.");
  await page.getByLabel(/Change note/).fill("Architect checked evidence; result link missing.");
  await page.getByRole("button",{name:"Save update"}).click();
  await page.getByRole("alert").filter({hasText:/Link the reviewed audit result/}).waitFor();
  assert.equal(sql("select revision from compass_sales_prospects where id='"+id+"'"),"2");
  // Verify failed validation kept all controlled audit inputs, then enter the missing link.
  assert.equal(await page.getByLabel("Architect audit status",{exact:true}).inputValue(),"ready_for_sales");
  assert.equal(await page.getByLabel(/Architect audit summary/).inputValue(),"Synthetic footprint review and 90-day direction.");
  await page.getByLabel(/Internal audit result/).fill("https://executive.example.test/tasks/audit");
  await page.getByLabel(/Change note/).fill("Architect linked reviewed synthetic audit.");
  await page.getByRole("button",{name:"Save update"}).click();
  try { await until(()=>sql("select architect_status || ':' || revision from compass_sales_prospects where id='"+id+"'")==="ready_for_sales:3","Architect audit persisted"); }
  catch(error) { console.error("Audit save refusal:",await page.getByRole("alert").allTextContents(),"Stored",sql("select architect_status,revision from compass_sales_prospects where id='"+id+"'")); throw error; }
  await page.reload({waitUntil:"networkidle"});
  await page.getByText("Read complete audit, raw findings and sources",{exact:true}).click();
  assert.equal(await page.getByRole("link",{name:/Open internal audit result/}).getAttribute("href"),"https://executive.example.test/tasks/audit");
  assert.equal(sql("select event_kind from compass_sales_history where prospect_id='"+id+"' and revision=3"),"architect_audit");
  if(SHOTS) await page.screenshot({path:SHOTS+"/architect-audit.png",fullPage:true});
  await page.getByLabel("Stage",{exact:true}).selectOption("outreach_approved");
  await page.getByLabel(/Change note/).fill("Synthetic explicit approval record.");
  await page.getByRole("button",{name:"Save update"}).click();
  await until(()=>sql("select stage || ':' || revision from compass_sales_prospects where id='"+id+"'")==="outreach_approved:4","approval recorded");
  await page.reload({waitUntil:"networkidle"});
  await checkPipeline(page,"outreach_approved",activeStates("outreach_approved"));
  await page.getByLabel(/Do not contact \/ opt-out reason/).fill("Synthetic opt-out");
  await page.getByLabel(/Change note/).fill("Received verified opt-out.");
  await page.getByRole("button",{name:"Save update"}).click();
  await until(()=>sql("select stage || ':' || revision from compass_sales_prospects where id='"+id+"'")==="lost:5","suppression recorded");
  await page.reload({waitUntil:"networkidle"});
  await page.getByText(/This suppression cannot be removed/).waitFor();
  assert.deepEqual(await page.getByLabel("Stage",{exact:true}).locator("option").allTextContents(),["Lost"]);
  const lostPipeline=await checkPipeline(page,"lost",lostStates("outreach_approved"),/Do not contact/);
  assert.match(await lostPipeline.locator("[data-sales-pipeline-outcome]").innerText(),/Last recorded stage: Outreach approved/);
  if(SHOTS) await lostPipeline.screenshot({path:SHOTS+"/pipeline-lost-suppressed.png"});
  await page.goto(base+"/sales/"+id+"?hist=2",{waitUntil:"networkidle"});
  await checkPipeline(page,"lost",lostStates("outreach_approved"),/Do not contact/);
  assert.equal(sql("select stage || ':' || revision from compass_sales_prospects where id='"+id+"'"),"lost:5","history pagination does not infer or rewrite the loss stage");
  assert.equal(sql("select count(*) from compass_sales_history where prospect_id='"+id+"'"),"5");
  await page.goto(base+"/sales?stage=lost",{waitUntil:"networkidle"});
  assert.ok(await page.getByRole("link",{name:/Example Valley HVAC/}).isVisible());
  if(SHOTS) await page.screenshot({path:SHOTS+"/sales-desktop.png",fullPage:true});
  await page.getByLabel("Search prospects").fill("example-valley.test");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.waitForURL(/q=example-valley.test/);
  assert.ok(await page.getByRole("link",{name:/Example Valley HVAC/}).isVisible());
  await page.getByLabel("Search prospects").fill("HVAC");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.waitForURL(/q=HVAC/);
  assert.ok(await page.getByRole("link",{name:/Example Valley HVAC/}).isVisible());
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"sales list does not overflow on mobile");
  if(SHOTS) await page.screenshot({path:SHOTS+"/sales-mobile.png",fullPage:true});

  await page.goto(base+"/sales/new",{waitUntil:"networkidle"});
  await page.getByLabel(/Business name/).fill("Another name for same business");
  await page.getByLabel(/Industry/).fill("HVAC");
  await page.getByLabel(/City \/ market/).fill("Wichita");
  await page.getByLabel(/State \/ region/).fill("KS");
  await page.getByLabel(/Official website/).fill("https://www.example-valley.test/about");
  await page.getByLabel(/Public discovery source/).fill("https://example-valley.test/services");
  await page.getByLabel(/Verified opportunity/).fill("Synthetic duplicate.");
  await page.getByLabel(/Next action \(required/).fill("Verify fit");
  await page.getByLabel(/Intake note/).fill("Duplicate intake fixture.");
  await page.getByRole("button",{name:"Add prospect"}).click();
  await page.getByRole("alert").filter({hasText:/already recorded/}).waitFor();
  assert.equal(sql("select count(*) from compass_sales_prospects"),"1");

  // Direct URLs and direct PostgREST cannot read or create agency data for a
  // signed-in non-admin team member or any client portal account.
  for(const u of [MEMBER,PORTAL]) {
    const other=await contextFor(browser,u,{width:1280,height:900});
    const op=await other.newPage();
    await op.goto(base+"/command",{waitUntil:"networkidle"});
    assert.ok(!new URL(op.url()).pathname.startsWith("/command"),"non-admin cannot access Command");
    assert.equal(await op.locator("[data-specialist]").count(),0);
    assert.equal(await op.getByRole("link",{name:"Command",exact:true}).count(),0);
    await op.goto(base+"/connect-agency",{waitUntil:"networkidle"});
    assert.ok(!new URL(op.url()).pathname.startsWith("/connect-agency"),"non-admin is denied agency Connect");
    assert.equal(await op.getByRole("navigation",{name:"Compass workspaces"}).count(),0,"non-admin has no agency workspace switcher");
    assert.equal(await op.getByText("Example Valley HVAC",{exact:true}).count(),0);
    await op.goto(base+"/sales/"+id,{waitUntil:"networkidle"});
    assert.ok(!new URL(op.url()).pathname.startsWith("/sales"));
    assert.equal(await op.getByText("Example Valley HVAC",{exact:true}).count(),0);
    assert.equal(await op.getByRole("link",{name:"Sales",exact:true}).count(),0);
    const headers={apikey:anonKey,authorization:"Bearer "+tokenFor(u),"content-type":"application/json"};
    for(const t of ["compass_sales_prospects","compass_sales_history"]) {
      const r=await fetch(gatewayUrl+"/rest/v1/"+t+"?select=*",{headers});
      assert.deepEqual(await r.json(),[],t+" is invisible to "+u.email);
    }
    const post=await fetch(gatewayUrl+"/rest/v1/compass_sales_prospects",{method:"POST",headers,body:JSON.stringify({name:"Forbidden",industry:"HVAC",city:"Test",state:"KS",source_url:"https://example.test",evidence_note:"Demo",researched_on:"2026-12-28",next_action:"Verify",last_change_note:"Forbidden"})});
    assert.ok(post.status>=400,"non-admin insert rejected");
    await other.close();
  }
  assert.equal(sql("select count(*) from compass_sales_prospects"),"1");
  await page.goto(base+"/sales/import",{waitUntil:"networkidle"});
  const batchItem={name:"Batch Roofing",industry:"Roofing",city:"Wichita",state:"KS",source_url:"https://batch-roofing.example.test",evidence_note:"Synthetic opportunity evidence",researched_on:sql("select (now() at time zone 'America/Chicago')::date"),next_action:"Check fit",last_change_note:"Synthetic batch"};
  await page.getByLabel("Prospect JSON").fill(JSON.stringify([batchItem,{...batchItem,name:"Batch Electrical",industry:"Electrical",source_url:"https://batch-electric.example.test"}]));
  await page.getByRole("button",{name:"Add discovered prospects"}).click();
  await page.waitForURL(/\/sales\?added=2/);
  assert.equal(sql("select count(*) from compass_sales_prospects"),"3");
  await page.goto(base+"/sales/import",{waitUntil:"networkidle"});
  await page.getByLabel("Prospect JSON").fill(JSON.stringify([{...batchItem,name:"Would be new" },batchItem]));
  await page.getByRole("button",{name:"Add discovered prospects"}).click();
  await page.getByRole("alert").filter({hasText:/No partial batch was added/}).waitFor();
  assert.equal(sql("select count(*) from compass_sales_prospects"),"3");
  assert.equal(sql("select count(*) from compass_sales_prospects where name='Would be new'"),"0");

  // Rehearse other real terminal and hold paths through the existing UI. These
  // fictional records are in the throwaway replay; the stepper only reads.
  const roofingId=sql("select id from compass_sales_prospects where name='Batch Roofing'");
  const electricalId=sql("select id from compass_sales_prospects where name='Batch Electrical'");
  await page.setViewportSize({width:1280,height:900});
  await page.goto(base+"/sales/"+electricalId,{waitUntil:"networkidle"});
  await checkPipeline(page,"discovered",activeStates("discovered"));
  await page.getByLabel("Conflict screening",{exact:true}).selectOption("blocked");
  await page.getByLabel(/Conflict check basis/).fill("Synthetic conflict fixture blocks outreach.");
  await page.getByLabel(/Change note/).fill("Recorded a fictional conflict.");
  await page.getByRole("button",{name:"Save update"}).click();
  await until(()=>sql("select stage || ':' || revision from compass_sales_prospects where id='"+electricalId+"'")==="discovered:2","conflict hold saved");
  await page.reload({waitUntil:"networkidle"});
  const blocked=await checkPipeline(page,"discovered",activeStates("discovered"),/Conflict blocked/);
  if(SHOTS) await blocked.screenshot({path:SHOTS+"/pipeline-conflict-hold.png"});
  await page.getByLabel("Stage",{exact:true}).selectOption("lost");
  await page.getByLabel(/Change note/).fill("Closed after synthetic conflict check.");
  await page.getByRole("button",{name:"Save update"}).click();
  await until(()=>sql("select stage || ':' || revision from compass_sales_prospects where id='"+electricalId+"'")==="lost:3","early loss recorded");
  await page.reload({waitUntil:"networkidle"});
  await checkPipeline(page,"lost",lostStates("discovered"),/Conflict blocked/);
  await page.goto(base+"/sales/"+roofingId,{waitUntil:"networkidle"});
  await checkPipeline(page,"discovered",activeStates("discovered"));
  await page.getByLabel(/Fit score \/ 100/).fill("90");
  await page.getByLabel(/Fit score reasoning/).fill("Synthetic completed qualification.");
  await page.getByLabel("Conflict screening",{exact:true}).selectOption("clear");
  await page.getByLabel(/Conflict check basis/).fill("Synthetic clearance only.");
  await page.getByLabel("Business email",{exact:true}).fill("info@batch-roofing.example.test");
  await page.getByLabel(/Public contact source/).fill("https://batch-roofing.example.test");
  for(const next of orderedPipelineStages.slice(1)) {
    await page.getByLabel("Stage",{exact:true}).selectOption(next);
    await page.getByLabel(/Change note/).fill("Synthetic recorded stage: "+next);
    await page.getByRole("button",{name:"Save update"}).click();
    await until(()=>sql("select stage from compass_sales_prospects where id='"+roofingId+"'")===next,"fixture stage "+next);
    await page.reload({waitUntil:"networkidle"});
    await checkPipeline(page,next,activeStates(next));
  }
  const won=await checkPipeline(page,"won",activeStates("won"));
  if(SHOTS) await won.screenshot({path:SHOTS+"/pipeline-won.png"});
  await page.getByLabel(/Do not contact \/ opt-out reason/).fill("Synthetic post-win opt-out");
  await page.getByLabel(/Change note/).fill("Recorded fictional post-win suppression.");
  await page.getByRole("button",{name:"Save update"}).click();
  await until(()=>sql("select stage || ':' || revision from compass_sales_prospects where id='"+roofingId+"'")==="won:9","post-win suppression preserves won");
  await page.reload({waitUntil:"networkidle"});
  await checkPipeline(page,"won",activeStates("won"),/Do not contact/);
  assert.equal(sql("select stage || ':' || revision from compass_sales_prospects where id='"+roofingId+"'"),"won:9");
  await page.goto(base+"/connect-agency",{waitUntil:"networkidle"});
  const pipelineView=page.getByRole("region",{name:"Canonical agency pipeline"});
  assert.match(await pipelineView.getByRole("link",{name:/Won/}).innerText(),/Won\s*1/);
  assert.match(await pipelineView.getByRole("link",{name:/Lost/}).innerText(),/Lost\s*2/);
  assert.equal(await page.getByRole("region",{name:"Agency next actions"}).getByText("No unsuppressed open prospects.",{exact:true}).count(),1);
  assert.equal(sql("select count(*) from compass_sales_prospects"),"3","agency reads the existing register only");
  // One new fictional discovered prospect for the scorecard-specific proof.
  await page.goto(base+"/sales/import",{waitUntil:"networkidle"});
  await page.getByLabel("Prospect JSON").fill(JSON.stringify([{...batchItem,name:"Synthetic Scorecard",industry:"HVAC",source_url:"https://scorecard.example.test"}]));
  await page.getByRole("button",{name:"Add discovered prospects"}).click();
  await page.waitForURL(/\/sales\?added=1/);
  const scoreId=sql("select id from compass_sales_prospects where name='Synthetic Scorecard'");
  await page.goto(base+"/sales/"+scoreId,{waitUntil:"networkidle"});
  assert.equal(await page.getByText("Not graded",{exact:true}).count(),3);
  assert.equal(await page.locator("[data-comparison-row]").count(),12);
  await page.getByLabel("Architect audit status",{exact:true}).selectOption("draft");
  const today=sql("select (now() at time zone 'America/Chicago')::date");
  const end=sql("select ((now() at time zone 'America/Chicago')::date-1)::date");
  const start=sql("select ((now() at time zone 'America/Chicago')::date-28)::date");
  await page.getByLabel(/Audit check date/).fill(today);
  await page.getByLabel(/Architect audit summary/).fill("Synthetic public evidence and next action. 30d check calls; 60d publish cases; 90d measure outcomes.");
  await page.getByLabel(/Internal audit result/).fill("https://scorecard.example.test/audit");
  await page.getByText("Edit verified publishing counts (optional)",{exact:true}).click();
  await page.getByLabel("Observation window start",{exact:true}).fill(start);
  await page.getByLabel("Observation window end (inclusive)",{exact:true}).fill(end);
  await page.getByLabel("Social posts actual (28 days)",{exact:true}).fill("8");
  await page.getByLabel("Social posts verified source",{exact:true}).fill("https://scorecard.example.test/social");
  await page.getByLabel("Blog posts actual (28 days)",{exact:true}).fill("0");
  await page.getByLabel("Blog posts verified source",{exact:true}).fill("https://scorecard.example.test/blog");
  await page.getByText("Edit public website grade (optional)",{exact:true}).click();
  await page.getByLabel("Website review date",{exact:true}).fill(today);
  await page.getByLabel("Website review source",{exact:true}).fill("https://scorecard.example.test");
  await page.getByLabel("Website grade scope and evidence",{exact:true}).fill("Fictional sampled desktop site only");
  for(const [i,v] of ["Service and market clarity","Desktop design and brand","Navigation and sampled routes","Core service detail","Local proof","Public trust","Title, meta and canonical","Semantics and basic accessibility","Visible lead path","Current useful content"].entries()){
    await page.getByLabel(v+" (0–10)",{exact:true}).fill(String([8,8,8,7,8,8,10,4,9,2][i]));
  }
  await page.getByLabel(/Change note/).fill("Verified fictional website and social count; no outreach.");
  await page.getByRole("button",{name:"Save update"}).click();
  await page.waitForURL(/\/sales\/[^/]+\?saved=1/);
  await page.getByText("72/100 · C",{exact:true}).waitFor();
  await page.getByText("40/100 · F",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-comparison-row]").count(),12);
  assert.deepEqual(await page.locator("[data-comparison-row] > div").evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).borderTopWidth)),Array(24).fill("2px"));
  assert.equal(await page.getByText("14/20",{exact:true}).count(),1);
  await page.getByText("0 / 28 days",{exact:true}).waitFor();
  assert.equal(sql("select stage || ':' || conflict_status || ':' || revision from compass_sales_prospects where id='"+scoreId+"'"),"discovered:unchecked:2");
  assert.equal(sql("select (architect_cadence->'blog'->>'count') from compass_sales_prospects where id='"+scoreId+"'"),"0");
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByText("Read complete audit, raw findings and sources",{exact:true}).click();
  await page.getByRole("link",{name:"Open internal audit result ↗"}).waitFor({state:"visible"});
  // Unrelated saved change preserves grades, status and revision.
  await page.getByLabel(/Change note/).fill("Fictional unrelated follow-up; grades retained.");
  await page.getByRole("button",{name:"Save update"}).click();
  await until(()=>sql("select revision from compass_sales_prospects where id='"+scoreId+"'")==="3","unrelated update persisted");
  await page.reload({waitUntil:"networkidle"});
  await page.getByText("72/100 · C",{exact:true}).waitFor();
  await page.getByText("40/100 · F",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-comparison-row]").count(),12);
  assert.equal(await page.getByText("14/20",{exact:true}).count(),1);
  assert.equal(sql("select count(*) from compass_sales_history where prospect_id='"+scoreId+"'"),"3");
  console.log("Architect native authenticated UI scorecard persistence and held stage proof passed.");
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  console.log("Compass Sales and Command entry-point browser checks passed: role directory, canonical links, responsive and admin isolation; sales intake, stage/evidence gate, read-only pipeline bubbles and terminal/hold paths, source history, duplicate, and suppression.");
} catch (e) {
  console.error(logs); throw e;
} finally {
  await browser?.close();
  app.kill("SIGTERM");
  gateway.closeAllConnections();
  await new Promise(r=>gateway.close(r));
}
