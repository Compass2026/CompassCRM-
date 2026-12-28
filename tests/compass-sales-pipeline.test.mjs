import assert from "node:assert/strict";
import { test } from "node:test";
import { salesStages } from "../src/lib/compass-sales.ts";
import { salesPipelineProgress, salesPipelineStages } from "../src/lib/compass-sales-pipeline.ts";

const states = progress => progress.steps.map(step=>step.state);
test("pipeline uses the canonical ordered stages without treating Lost as the step after Won",()=>{
  assert.deepEqual(salesPipelineStages,salesStages.filter(stage=>stage!=="lost"));
  for(const [index,stage] of salesPipelineStages.entries()) {
    const progress=salesPipelineProgress(stage);
    assert.equal(progress.activeStep,index+1);
    assert.equal(progress.lost,false);
    assert.deepEqual(states(progress),salesPipelineStages.map((_,i)=>i<index?"complete":i===index?"current":"upcoming"));
  }
});
test("loss closes from the last recorded open stage and never completes later stages",()=>{
  for(const [index,stage] of salesPipelineStages.slice(0,-1).entries()) {
    const progress=salesPipelineProgress("lost",stage);
    assert.equal(progress.activeStep,null);
    assert.equal(progress.lost,true);
    assert.equal(progress.lastReached,stage);
    assert.deepEqual(states(progress),salesPipelineStages.map((_,i)=>i<index?"complete":i===index?"last-reached":"not-reached"));
  }
});
test("loss with missing or contradictory history does not invent completed steps",()=>{
  for(const previous of [null,"won","lost"]) {
    const progress=salesPipelineProgress("lost",previous);
    assert.equal(progress.lastReached,null);
    assert.ok(progress.steps.every(step=>step.state==="unverified"));
  }
});
