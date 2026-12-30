// Real React HTML rendering of exact component; synthetic only. No DB, auth,
// provider or external requests. Native PostgREST full UI separately required.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const require=createRequire(import.meta.url);
const modules=new Map();
const files={"architect-scorecard":"src/lib/architect-scorecard.ts","compass-sales":"src/lib/compass-sales.ts",component:"src/components/architect-scorecard.tsx"};
function compile(key){
 if(modules.has(key))return modules.get(key).exports;
 const compiled={exports:{}};modules.set(key,compiled);
 const code=ts.transpileModule(readFileSync(files[key],"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const localRequire=(name)=>{
   if(["@/lib/architect-scorecard","./architect-scorecard.ts"].includes(name)) return compile("architect-scorecard");
   if(name==="@/lib/compass-sales")return compile("compass-sales");
   return require(name);
 };
 new Function("require","module","exports",code)(localRequire,compiled,compiled.exports);
 return compiled.exports;
}
const Component=compile("component").ArchitectScorecard;
const asOf="2026-12-30";
const p={architect_status:"draft",architect_date:asOf,architect_summary:"Verified sampled page. 30d improve. 60d create case pages. 90d track leads. Opener: Help customers find a service. CURRENT → COMPASS weekly: Social unverified → 5 (2 Reels); blogs latest listed July 2021 → 3; GBP unverified → 5; new webpages unverified → 1.",architect_result_url:"https://example.test/audit",architect_evidence_url:"https://example.test/site"};
const e=(count)=>({count,start:"2026-12-02",end:"2026-12-29",source:"https://example.test/posts",complete:true});
function render(extra={},evidence={}){return renderToStaticMarkup(createElement(Component,{prospect:{...p,...extra},asOf,evidence}));}
test("real component render differentiates unknown coverage, four targets, preserves source links and full audit collapsed",()=>{
 const html=render();
 assert.ok(html.includes("Not graded"));assert.ok(html.includes("0/4 full counts verified")||html.includes("0<!-- -->/4 full counts verified"));
 for(const s of ["Website","90+ · A","Social posts","Blog posts","Google Business Profile","New webpages","Core 50 keywords","Brand &amp; design","Website content &amp; UX","Local trust","Technical SEO","Google &amp; Bing rankings","AI search visibility","Lead capture &amp; CRM","Compass Connect","https://example.test/audit","Read complete audit, raw findings and sources"])assert.ok(html.includes(s),s);
 assert.ok(!html.includes('open=""'));
 assert.equal((html.match(/data-comparison-row/g)||[]).length,12);
 assert.ok(html.includes('bg-emerald-100') && html.includes('bg-slate-100'));
 assert.ok(html.includes("border-2 border-emerald-500") && html.includes("border-2 border-slate-400"));
});
test("real component render shows separate website grade C and measured social grade F, explicit zero blog",()=>{
 const review={asOf,scope:"synthetic desktop review",source:"https://example.test",scores:Object.fromEntries(compile("architect-scorecard").websiteChecks.map(([k],i)=>[k,[8,8,8,7,8,8,10,4,9,2][i]]))};
 const html=render({architect_website_review:review},{social:e(8),blog:e(0)});
 assert.ok(html.includes("72/100 · C"));assert.ok(html.includes("40/100 · F"));assert.ok(html.includes("0 / 28 days"));
 assert.ok(html.includes("border-2 border-orange-400")); assert.ok(html.includes("16/20"));assert.ok(html.includes("17/30"));assert.ok(html.includes("16/20"));assert.ok(html.includes("14/20"));assert.ok(html.includes("9/10 visible lead path"));
 assert.ok(html.includes("synthetic desktop review"));assert.ok(html.includes("Not graded")); // overall remains incomplete
});

test("isolated Chromium desktop/mobile layout and evidence disclosure (requires built CSS and browser)",{skip:process.env.ARCHITECT_RENDER_BROWSER!=="1"},async()=>{
 const {readdirSync}=await import("node:fs");
 const {chromium}=await import("playwright-core");
 const css=process.env.ARCHITECT_CSS_PATH?readFileSync(process.env.ARCHITECT_CSS_PATH,"utf8"):readdirSync(".next/static/css").filter(x=>x.endsWith(".css")).map(x=>readFileSync(".next/static/css/"+x,"utf8")).join("\n");
 const review={asOf,scope:"synthetic desktop public review",source:"https://example.test",scores:Object.fromEntries(compile("architect-scorecard").websiteChecks.map(([k],i)=>[k,[8,8,8,7,8,8,10,4,9,2][i]]))};
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH??"/usr/bin/chromium",headless:true,args:["--no-sandbox","--disable-dev-shm-usage"]});
 try{
 for(const width of [1365,390]){
  const ctx=await browser.newContext({viewport:{width,height:900}});
  await ctx.route("**/*",route=>route.abort());
  const page=await ctx.newPage();
  await page.setContent("<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'><style>"+css+"body{font-family:Inter,Arial,sans-serif!important}</style></head><body class='bg-background text-foreground font-sans'><main style='margin:12px'>"+render({architect_website_review:review},{social:e(8),blog:e(0)})+"</main></body></html>");
  await page.getByText("72/100 · C",{exact:true}).waitFor();
  await page.getByText("40/100 · F",{exact:true}).waitFor();
  await page.getByText("0 / 28 days",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-comparison-row]").count(),12);
  assert.deepEqual(await page.locator("[data-comparison-row] > div").evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).borderTopWidth)),Array(24).fill("2px"));
  if(width===1365 && process.env.ARCHITECT_SCORECARD_SCREENSHOT) await page.screenshot({path:process.env.ARCHITECT_SCORECARD_SCREENSHOT,fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"Horizontal overflow at "+width);
  const details=page.getByText("Read complete audit, raw findings and sources",{exact:true});
  assert.equal(await page.getByRole("link",{name:"Open internal audit result ↗"}).isVisible(),false);
  await details.click();assert.equal(await page.getByRole("link",{name:"Open internal audit result ↗"}).isVisible(),true);
  await ctx.close();
 }
 }finally{await browser.close();}
});
