import { test } from "node:test";
import assert from "node:assert/strict";
import { organicKeywordLookup } from "../src/lib/organic-keyword-lookup.ts";
const client={name:"Fixture",website_url:"https://fixture.test",sites:[]};
const kw=(id,service_id=null)=>({id,keyword:"keyword "+id,service_id,city:"Town",intent:null,priority:"p1",is_money:false,target_url:null,service:null,segment:null});
const before="2026-12-14T06:00:00Z",later="2026-12-21T06:00:00Z",now="2026-12-29T12:00:00Z";
const run=(id,date,status="complete",triggered_by="cron")=>({id,status,started_at:date,completed_at:date,checks_count:1,error:null,triggered_by});
const obs=(keyword_id,run_id,recorded_at,position,site_host="fixture.test",url_ranked=position===null?null:"https://fixture.test/roof",location_id="home")=>({keyword_id,run_id,recorded_at,position,site_host,url_ranked,location_id,result_type:"organic"});
const build=(overrides={})=>organicKeywordLookup({client,keywords:[kw("a"),kw("b")],locations:[{id:"home",name:"Town, MO"},{id:"other",name:"Elsewhere, MO"}],runs:[run("old",before),run("new",later)],observations:[],now,...overrides});
test("latest exact rank, prior same market/site complete scheduled run and explicit not measured",()=>{
  const rows=build({observations:[obs("a","old",before,12),obs("a","new",later,4),obs("foreign","new",later,1),{...obs("b","new",later,1),result_type:"map_pack"}]});
  assert.equal(rows.length,2);
  assert.deepEqual([rows[0].market,rows[0].site,rows[0].latest.position,rows[0].previous.position,rows[0].movement],["Town, MO","fixture.test",4,12,"Up 8"]);
  assert.equal(rows[0].latest.checkedAt,later);
  assert.equal(rows[1].latest.state,"not_measured");
});
test("explicit scoped absence differs from missing, no older verified rank replaces third-party latest",()=>{
  let [r]=build({observations:[obs("a","old",before,5),obs("a","new",later,null)]});
  assert.equal(r.latest.state,"not_found");assert.equal(r.movement,"Dropped out of top 100");
  [r]=build({observations:[obs("a","old",before,5),obs("a","new",later,1,"fixture.test","https://directory.test/fixture")]});
  assert.equal(r.latest.state,"unverified");assert.equal(r.latest.position,null);assert.equal(r.previous.position,5);assert.equal(r.movement,"Not comparable");
  [r]=build({observations:[obs("a","new",later,null,null)]});assert.equal(r.latest.state,"unverified");
});
test("market, run, exact site scope and duplicates prevent misleading movement",()=>{
  const rows=build({observations:[obs("a","old",before,8),obs("a","new",later,2,"fixture.test","https://fixture.test","other")]});
  assert.equal(rows.filter(r=>r.keyword==="keyword a").length,2);assert.ok(rows.every(r=>!r.movement.startsWith("Up")));
  let [r]=build({observations:[obs("a","old",before,8),obs("a","new",later,2)],runs:[run("old",before),run("new",later,"failed")]});assert.equal(r.movement,"Not comparable");
  [r]=build({observations:[obs("a","old",before,8,null),obs("a","new",later,2)]});assert.equal(r.previous.position,8);assert.equal(r.movement,"Not comparable");
  [r]=build({observations:[obs("a","old",before,8),obs("a","new",later,2),obs("a","new",later,3)]});assert.equal(r.latest.state,"unverified");assert.equal(r.movement,"Not comparable");
  [r]=build({observations:[obs("a","new",later,2,"fixture.test","https://fixture.test","foreign-market")]});assert.equal(r.latest.state,"unverified");assert.equal(r.market,"Unresolved recorded market");
});
test("brand-specific ownership, sibling website rejected; unknown service stays unverified",()=>{
  const multi={name:"Fixture group",website_url:"https://group.test",sites:[],client_brand_workspaces:[
    {id:"a",name:"A",website_url:"https://a.test",blog_site_id:null,service_ids:["service-a"]},
    {id:"b",name:"B",website_url:"https://b.test",blog_site_id:null,service_ids:["service-b"]}]};
  const rows=build({client:multi,keywords:[kw("a","service-a"),kw("b")],observations:[obs("a","old",before,9,"a.test","https://a.test/roof"),obs("a","new",later,3,"a.test","https://a.test/roof"),obs("b","new",later,2,"b.test","https://b.test/roof")]});
  assert.equal(rows[0].site,"a.test");assert.equal(rows[0].latest.position,3);assert.equal(rows[0].movement,"Up 6");
  assert.equal(rows[1].latest.state,"unverified");
  const [r]=build({client:multi,keywords:[kw("a","service-a")],observations:[obs("a","new",later,1,"a.test","https://b.test/roof")]});
  assert.equal(r.latest.state,"unverified");assert.equal(r.latest.position,null);
});
