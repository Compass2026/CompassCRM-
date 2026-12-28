import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedStages, readSalesForm, readSalesBatch, validPublicUrl, centralDate } from "../src/lib/compass-sales.ts";

function form(overrides={}) {
  const f=new FormData();
  const base={name:"Example Heating",industry:"HVAC",city:"Wichita",state:"KS",website_url:"https://example.test",source_url:"https://directory.example.test/business",evidence_note:"Website shows no estimate request; staffing unknown.",researched_on:"2026-12-28",next_owner:"Scout",next_action:"Verify fit and conflict",conflict_status:"unchecked",last_change_note:"Initial public research"};
  for(const [k,v] of Object.entries({...base,...overrides})) if(v!==null) f.set(k,v);
  return f;
}
test("Scout captures unknowns without inventing a score or contact",()=>{
  const result=readSalesForm(form(),undefined,"2026-12-28");
  assert.ok("row" in result);
  assert.equal(result.row.fit_score,null);
  assert.equal(result.row.business_email,null);
  assert.equal(result.stage,"discovered");
  assert.equal(result.row.deal_value_cents,null);
});
test("Qualification requires evidence, source, explicit conflict clearance and sourced contact for approval",()=>{
  const base=readSalesForm(form(),undefined,"2026-12-28").row;
  const current={...base,stage:"discovered"};
  for(const change of [
    {fit_score:"80"},
    {fit_score:"80",fit_note:"Reason",stage:"qualified"},
    {fit_score:"79",fit_note:"Reason",stage:"qualified",conflict_status:"clear",conflict_note:"Reviewed"},
    {stage:"outreach_approved"},
    {business_email:"owner@example.test"},
    {source_url:"javascript:alert(1)"},
    {researched_on:"2026-12-30"},
  ]) assert.ok("error" in readSalesForm(form({...change,last_change_note:"Different note"}),current,"2026-12-28"));
  const qualified=readSalesForm(form({stage:"qualified",fit_score:"90",fit_note:"Fit evidence",conflict_status:"clear",conflict_note:"No current-client conflict; independent basis checked",last_change_note:"Verified fit"}),current,"2026-12-28");
  assert.ok("row" in qualified);
  assert.deepEqual(allowedStages("qualified"),["qualified","outreach_approved","lost"]);
  assert.deepEqual(allowedStages("lost"),["lost"]);
  assert.ok("error" in readSalesForm(form({...qualified.row,stage:"outreach_approved",last_change_note:"Approved"}),{...qualified.row,stage:"qualified"},"2026-12-28"));
  assert.equal(validPublicUrl("https://user:pw@example.test"),false);
  assert.equal(centralDate(new Date("2027-01-01T02:00:00Z")),"2026-12-31");
});
test("Suppression is a closed hold; an open row always needs a next task",()=>{
  const current={...readSalesForm(form(),undefined,"2026-12-28").row,stage:"discovered"};
  assert.ok("error" in readSalesForm(form({stage:"discovered",next_action:"",last_change_note:"Cleared task"}),current,"2026-12-28"));
  const held=readSalesForm(form({stage:"discovered",suppression_reason:"Business requested no contact",last_change_note:"Recorded opt-out",due_on:"2027-01-02"}),current,"2026-12-28");
  assert.ok("row" in held);
  assert.equal(held.stage,"lost");
  assert.equal(held.row.next_action,"");
  assert.equal(held.row.due_on,null);
});

test("bounded daily batch accepts only sourced discoveries, never stages or fabricated ownership",()=>{
  const row={name:"Batch Example",industry:"Roofing",city:"Wichita",state:"KS",source_url:"https://example.test",evidence_note:"Verified public gap.",researched_on:"2026-12-28",next_action:"Check fit",last_change_note:"Scout research"};
  const ok=readSalesBatch(JSON.stringify([row]),"2026-12-28");
  assert.equal(ok.rows.length,1);
  assert.equal(ok.rows[0].next_owner,"Scout");
  assert.equal(ok.rows[0].conflict_status,"unchecked");
  assert.ok("error" in readSalesBatch(JSON.stringify([{...row,stage:"won"}]),"2026-12-28"));
  assert.ok("error" in readSalesBatch(JSON.stringify(Array(21).fill(row)),"2026-12-28"));
  assert.ok("error" in readSalesBatch(JSON.stringify([row,{...row,source_url:""}]),"2026-12-28"));
});

test("Architect audit requires factual check date, summary and internal result link; stage is independent",()=>{
  const current={...readSalesForm(form(),undefined,"2026-12-28").row,stage:"discovered"};
  const audit={stage:"discovered",architect_status:"ready_for_sales",architect_summary:"Verified evidence and 90-day direction",architect_date:"2026-12-28",last_change_note:"Architect reviewed"};
  assert.ok("error" in readSalesForm(form(audit),current,"2026-12-28"));
  const result=readSalesForm(form({...audit,architect_result_url:"https://executive.example.test/tasks/audit"}),current,"2026-12-28");
  assert.equal(result.row.architect_status,"ready_for_sales");
  assert.equal(result.stage,"discovered");
});
