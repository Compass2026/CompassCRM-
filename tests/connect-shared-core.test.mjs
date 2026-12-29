import test from "node:test";
import assert from "node:assert/strict";
import { businessDay, connectTimeZone } from "../src/lib/connect-business-time.ts";
import { monthKey, monthRows } from "../src/lib/compass-connect.ts";
import { repeatIds } from "../src/lib/connect-followups.ts";
import { daysSince, pipelineModel } from "../src/lib/connect-pipeline.ts";

test("account-specific local dates differ at the same instant; legacy Central unchanged", () => {
  const now = Date.parse("2027-01-01T07:00:00Z");
  assert.equal(businessDay(now), "2027-01-01");
  assert.equal(businessDay(now, "America/Los_Angeles"), "2026-12-31");
  assert.equal(monthKey(now, "America/Los_Angeles"), "2026-12");
  assert.equal(monthKey(now, "America/New_York"), "2027-01");
  const record={ id:"first", received_at:"2027-01-01T07:00:00Z",status:"new" };
  assert.deepEqual(monthRows([record], "2026-12", now, "America/Los_Angeles"), [record]);
  assert.deepEqual(monthRows([record], "2026-12", now), []);
  assert.equal(connectTimeZone("not-a-timezone"), null);
  assert.throws(()=>businessDay(now,"invalid"),/Invalid business timezone/);
});
test("age and next-step attention use the account day rather than the agency timezone", () => {
  const timestamp="2026-12-20T07:00:00Z";
  assert.equal(daysSince(timestamp,"2026-12-27"),7);
  assert.equal(daysSince(timestamp,"2026-12-27","America/Los_Angeles"),8);
  const lead={id:"lead",client_id:"a",status:"new",received_at:timestamp};
  assert.equal(pipelineModel([lead],"2026-12-27").attention.length,0);
  assert.equal(pipelineModel([lead],"2026-12-27","America/Los_Angeles").attention.length,1);
});
test("matching contact information on different businesses is not a repeat hint", () => {
  const one={id:"a1",client_id:"a",email:"contact@example.test",phone_e164:"+15555550100"};
  const two={id:"b1",client_id:"b",email:"CONTACT@example.test",phone_e164:"+15555550100"};
  const three={id:"a2",client_id:"a",email:"CONTACT@example.test"};
  assert.deepEqual([...repeatIds([one,two])],[]);
  assert.deepEqual([...repeatIds([one,two,three])].sort(),["a1","a2"]);
});
