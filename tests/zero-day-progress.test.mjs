import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {buildProgress} from "../src/lib/zero-day-progress.ts";
const c={id:"fixture-client",name:"Fixture",status:"active",service_scope:"full",website_url:"https://example.com",dba:null,ga4_property:"properties/fixture",gsc_property:"sc-domain:example.com"};
const input=()=>({clients:[c],sites:[],brands:[],lists:[],keywords:[],audits:[],observations:[],runs:[],locations:[],ga4:[],gsc:[],inquiries:[],sources:[],now:"2026-12-30T18:00:00Z",today:"2026-12-30"});
const keywords=Array.from({length:50},(_,i)=>"term-"+i);
const list={id:"list",client_id:c.id,brand_workspace_id:null,version:1,status:"approved",keyword_ids:keywords,approved_at:"2026-10-01"};
const scores=Object.fromEntries(["clarity","visual","navigation","services","localProof","trust","metadata","semantics","conversion","freshness"].map(k=>[k,7]));
const review={asOf:"2026-12-01",source:"https://example.com",scope:"Same measured pages",scores};
const revision={client_id:c.id,revision:1,kind:"baseline",recorded_at:"2026-12-02T12:00:00Z",website_review:review,evidence:{},plan_30:null,plan_60:null,plan_90:null,change_note:"fixture",recorded_by:"fixture-admin"};
test("unknown remains unknown; no invented baseline, sessions, leads or rank",()=>{
 const [r]=buildProgress(input());assert.equal(r.audit.frozen,false);assert.equal(r.audit.currentGrade,null);assert.equal(r.audit.gradeDelta,null);assert.equal(r.lists.approved,null);assert.equal(r.ga4,null);assert.equal(r.ga4Visitors,null);assert.equal(r.leadReceipts,null);assert.equal(r.organic.last,null);assert.equal(r.audit.channels.filter(c=>c.result).length,0);
});
test("baseline is preserved and grade change only from same source/sample",()=>{
 const a=input();a.audits=[revision,{...revision,revision:2,kind:"website",recorded_at:"2026-12-29T12:00:00Z",website_review:{...review,asOf:"2026-12-29",scores:{...scores,clarity:9}}}];
 let [r]=buildProgress(a);assert.equal(r.audit.baselineGrade.score,70);assert.equal(r.audit.currentGrade.score,72);assert.equal(r.audit.gradeDelta,2);
 a.audits[1].website_review.scope="Different pages";[r]=buildProgress(a);assert.equal(r.audit.gradeDelta,null);
 a.audits[1].website_review.source="https://other.com";[r]=buildProgress(a);assert.equal(r.audit.currentGrade,null);
});
test("first approved fifty kept separate from latest cohort; proposed ignored",()=>{
 const a=input();a.lists=[{...list,status:"superseded"},{...list,id:"new",version:2,keyword_ids:[...keywords,"expansion"]},{...list,id:"proposal",status:"proposed",version:3}];
 const [r]=buildProgress(a);assert.equal(r.lists.original,50);assert.equal(r.lists.approved,51);assert.equal(r.lists.retained,50);assert.equal(r.lists.added,1);
});
test("brands own their keyword scope; client grade never copied into brand",()=>{
 const a=input();a.audits=[revision];a.brands=[{id:"b1",client_id:c.id,name:"One",website_url:"https://one.com",blog_site_id:null,service_ids:["s1"],ga4_property:null,gsc_property:null},{id:"b2",client_id:c.id,name:"Two",website_url:"https://two.com",blog_site_id:null,service_ids:["s2"],ga4_property:null,gsc_property:null}];
 a.keywords=[{id:"k1",client_id:c.id,keyword:"one",city:"market",service_id:"s1",is_active:true,is_tracked:true}];a.lists=[{...list,brand_workspace_id:"b1"}];
 const [r,s]=buildProgress(a);assert.equal(r.host,"one.com");assert.equal(r.lists.approved,50);assert.equal(s.lists.approved,null);assert.equal(r.lists.tracked,1);assert.equal(s.lists.tracked,0);assert.equal(r.audit.currentGrade,null);assert.equal(s.audit.baselineGrade,null);
});
test("website conversions only same-client verified source and page host; deduplicate; GA4 host and month match",()=>{
 const a=input();a.sources=[{id:"src",client_id:c.id,site_url:"https://example.com",kind:"website_form",enabled:true},{id:"phone",client_id:c.id,site_url:"https://example.com",kind:"phone_call",enabled:true}];const x={source_id:"src",client_id:c.id,submission_id:"receipt-1",submitted_at:"2026-12-28T00:00:00Z",page_url:"https://example.com/contact"};
 a.inquiries=[x,x,{...x,submission_id:"receipt-2",page_url:"https://elsewhere.com"},{...x,submission_id:"receipt-3",source_id:"phone"},{...x,submission_id:"receipt-4",client_id:"foreign"},{...x,submission_id:"receipt-5",submitted_at:"2026-11-01T00:00:00Z"}];
 const g={client_id:c.id,property:c.ga4_property,period:"2026-11",period_end:"2026-11-30",created_at:"2026-12-04T00:00:00Z",data:{host:"example.com",coverage:"complete_month",values:{website_sessions:120,website_users:83}}};
 a.ga4=[g,{...g,period:"2026-12",period_end:"2026-12-26",data:{host:"example.com",coverage:"month_to_date",values:{website_sessions:900}}},{...g,period:"2026-10",period_end:"2026-10-31",data:{host:"elsewhere.com",coverage:"complete_month",values:{website_sessions:900}}}];
 const [r]=buildProgress(a);assert.equal(r.leadReceipts,1);assert.equal(r.ga4.value,120);assert.equal(r.ga4.period,"2026-11");assert.equal(r.ga4Visitors.value,83);assert.equal(r.ga4Visitors.period,"2026-11");
});
test("organic evidence uses completed run, exact host and location, no foreign source",()=>{
 const a=input();a.keywords=[{id:"k",client_id:c.id,keyword:"one",city:"market",service_id:null,is_active:true,is_tracked:true}];a.locations=[{id:"loc",client_id:c.id,name:"market",city:"market",state:null,is_active:true}];a.runs=[{id:"run",client_id:c.id,status:"complete",started_at:"2026-12-28T00:00:00Z",completed_at:"2026-12-28T00:05:00Z",checks_count:1,error:null,triggered_by:"cron"}];a.observations=[{keyword_id:"k",result_type:"organic",site_host:"example.com",location_id:"loc",position:2,url_ranked:"https://example.com",recorded_at:"2026-12-28T00:01:00Z",run_id:"run"}];
 let [r]=buildProgress(a);assert.equal(r.organic.terms,1);assert.equal(r.top3,1);a.observations[0].site_host="wrong.com";[r]=buildProgress(a);assert.equal(r.organic.last,null);assert.equal(r.verifiedRows,0);
});
test("route independently gates before data read; admin nav only; no fixtures in source",()=>{
 const page=readFileSync(new URL("../src/app/(app)/zero-day-progress/page.tsx",import.meta.url),"utf8");
 const gate=readFileSync(new URL("../src/lib/compass-sales-server.ts",import.meta.url),"utf8");
 const nav=readFileSync(new URL("../src/components/app-nav.tsx",import.meta.url),"utf8");
 assert.match(page,/latest stored period end/);assert.doesNotMatch(page,/last import/);assert.match(page,/site grade unavailable/);assert.match(page,/GA4 website users/);
 assert.match(page,/const db=await salesAdminClient\(\);\s*const \{rows,error\}=await loadZeroDayProgress/);
 assert.match(gate,/if \(!me\) redirect\("\/login"\)/);assert.match(gate,/if \(me.role !== "admin"\) redirect\("\/"\)/);
 assert.match(nav,/sales \? \[\{ href: "\/sales"[\s\S]*href: "\/zero-day-progress"[\s\S]*: \[\]\)/);
 const loader=readFileSync(new URL("../src/lib/zero-day-progress-loader.ts",import.meta.url),"utf8");
 assert.doesNotMatch(loader,/\.insert\(|\.update\(|\.delete\(|\.rpc\(|service_role/);
 assert.match(loader,/select\("client_id,source_id,submission_id,submitted_at,page_url",count\)/);
});
