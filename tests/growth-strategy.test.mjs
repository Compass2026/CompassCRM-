import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultStrategyQuarter, isStrategyQuarter, quarterMonths, quarterLabel, safeStrategyUrl, strategyQuarterOptions, readStrategyForm, strategyPerformance } from "../src/lib/growth-strategy.ts";

test("quarter selection anticipates the next quarter and retains recorded periods", () => {
  assert.equal(defaultStrategyQuarter("2026-12-28"),"2027-01-01");
  assert.equal(defaultStrategyQuarter("2026-10-28"),"2026-10-01");
  assert.equal(defaultStrategyQuarter("2027-03-01"),"2027-04-01");
  assert.deepEqual(quarterMonths("2027-01-01"),["January","February","March"]);
  assert.equal(quarterLabel("2027-04-01"),"Q2 2027");
  assert.ok(strategyQuarterOptions("2027-01-01",["2020-04-01"],"2026-12-28").includes("2020-04-01"));
  for(const q of ["2027-02-01","2027-01-10","unknown","1999-01-01"]) assert.equal(isStrategyQuarter(q),false);
});
test("source URLs reject scripts, credentials, unencrypted links and unexpected ports", () => {
  assert.equal(safeStrategyUrl("https://docs.example.test/plan"),"https://docs.example.test/plan");
  for(const value of ["javascript:alert(1)","http://example.test","https://user:pass@example.test","https://example.test:8080","https://test.example/a b"]) assert.equal(safeStrategyUrl(value),null);
});
const form = () => {
  const f=new FormData();
  for (const [key,value] of Object.entries({quarter_start:"2027-01-01",revision:"3",source_url:"https://example.test/research",goal:"Grow relevant inquiries",research_notes:"Confirmed notes",month_one:"January",month_two:"February",month_three:"March",measure_plan:"Evidence needed",decision_notes:"Pending client approval",client_id:"spoofed"})) f.set(key,value);
  return f;
};
test("draft validation creates the next revision, with the server-bound client and no approval field", () => {
  assert.equal(readStrategyForm("actual-client",form()).row.client_id,"actual-client");
  assert.equal(readStrategyForm("actual-client",form()).row.revision,4);
  assert.equal(Object.hasOwn(readStrategyForm("actual-client",form()).row,"approved"),false);
  const f=form();f.set("month_two"," "); assert.match(readStrategyForm("actual-client",f).error,/Second monthly campaign/);
  f.set("month_two","x");f.set("revision","-1");assert.match(readStrategyForm("actual-client",f).error,/version/);
  f.set("revision","4");f.set("goal","a".repeat(2001));assert.match(readStrategyForm("actual-client",f).error,/Quarterly goal/);
});
test("performance does not turn missing data into zero or aggregate separate scopes", () => {
  const base={id:"1",client_id:"test",sequence:1,metric:"qualified_leads",scope:"Source A",source:"CRM",platform:"none",channel:"none",context:"existing_client",report_period:null,window_start:"2026-11-01",window_end:"2026-11-30",status:"measured",value:0,created_at:"2026-12-01T00:00:00Z"};
  const out=strategyPerformance([base,{...base,id:"2",sequence:2,scope:"Source B",status:"not_measured",value:null}],"2026-12-28");
  assert.equal(out[0].entries.length,2);
  assert.equal(out[0].entries[0].currentValue,0);
  assert.equal(out[0].entries[1].currentValue,null);
  assert.equal(out.find(m=>m.key==="forms").entries.length,0);
  assert.ok(out.find(m=>m.key==="gbp_call_clicks").label.includes("not calls"));
});
