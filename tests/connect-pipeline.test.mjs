import test from "node:test";
import assert from "node:assert/strict";
import { pipelineModel } from "../src/lib/connect-pipeline.ts";

const today="2026-12-27";
function lead(id,status="new",due=null){
  return {id,status,received_at:"2026-12-19T12:00:00Z",
    connect_followup:due?{action:"scheduled",task:"Call "+id,due}:null};
}
test("one prioritized queue, including due today and excluding closed, linked and test records",()=>{
  const rows=[lead("older"),lead("late","contacted","2026-12-23"),lead("future","new","2026-12-28"),
    lead("today","new",today),lead("late2","new","2026-12-25"),lead("contacted","contacted"),
    {...lead("estimate","contacted"),connect_sale:{stage:"estimate",estimate:120000}},
    lead("unclassified","closed","2026-12-02"),
    {...lead("won","closed",today),connect_sale:{stage:"won",agreed:125050,outcome:today}},
    {...lead("lost","closed",today),connect_sale:{stage:"lost"}},
    ...["linked","test"].map(kind=>({...lead(kind,"new",today),connect_source:{kind}}))];
  const p=pipelineModel([...rows,rows[0]],today);
  assert.equal(p.open.length,7);
  assert.deepEqual(p.attention.map(r=>r.id),["late","late2","today","older","contacted","estimate"]);
  assert.equal(p.priorities.get("today").task,"Call today");
  assert.equal(p.priorities.get("older").label,"New for 8 days");
  assert.equal(p.stats.revenue,125050);
  assert.equal(p.stats.outstanding,120000);
  rows[1].connect_followup.due="2026-12-28";
  assert.equal(pipelineModel(rows,today).attention.length,5);
});
test("Central day boundary, completed next steps and BHG-sized stage counts",()=>{
  const boundary=[{...lead("seven"),received_at:"2026-12-20T06:00:00Z"},
    {...lead("eight"),received_at:"2026-12-20T05:59:59Z"},
    {...lead("done","contacted"),connect_followup:{action:"completed",due:"2026-12-15"}}];
  const p=pipelineModel(boundary,today);
  assert.deepEqual(p.attention.map(r=>r.id),["eight","done"]);
  assert.equal(p.priorities.get("done").label,"No follow-up set");
  const rows=Array.from({length:59},(_,i)=>({...lead(String(i),i<21?"new":i<26?"contacted":"closed"),
    received_at:i<2?"2026-12-22T15:00:00Z":"2026-11-18T18:00:00Z"}));
  const model=pipelineModel(rows,today);
  assert.equal(model.open.length,26);
  assert.equal(model.attention.length,24);
  assert.equal(model.stats.revenue,0);
});
