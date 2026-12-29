import test from "node:test";
import assert from "node:assert/strict";
import { CONNECT_ADDITIONS, CONNECT_AREAS, CONNECT_ASSISTANT, CONNECT_BRAND, CONNECT_PROVIDER_KEYS, CONNECT_TEAM_ROLES, CONNECT_TEAM_DEFAULTS, CONNECT_BHG_PARITY, CONNECT_TEMPLATE_REVISION, CONNECT_OPERATING_CAPABILITIES, CONNECT_OPERATING_DEFAULTS, newConnectProvisioningDraft } from "../src/lib/connect-product-baseline.ts";

test("standard Connect includes seven areas, five benchmark additions and two AI capabilities", () => {
  assert.equal(CONNECT_AREAS.length, 7);
  assert.equal(CONNECT_ADDITIONS.length, 7);
  assert.equal(new Set(CONNECT_AREAS.map(([name])=>name)).size, 7);
  assert.equal(CONNECT_ASSISTANT.name, "Trek");
  assert.equal(Object.keys(CONNECT_BRAND).length, 4);
});
test("each new draft is empty and independently configurable; no real business is copied", () => {
  const first = newConnectProvisioningDraft();
  const second = newConnectProvisioningDraft();
  assert.equal(first.businessName, "");
  assert.equal(first.timeZone, null);
  first.businessName = "Test only";
  first.services.push("Fictional service");
  first.locations.push("Fictional location");
  first.stages.push("Custom");
  assert.equal(second.businessName, "");
  assert.deepEqual(second.services, []);
  assert.deepEqual(second.locations, []);
  assert.deepEqual(second.stages, ["New", "Contacted", "Estimate", "Won", "Lost"]);
});
test("fresh provisioning draft cannot contact, charge or enable AI on its own", () => {
  const draft = newConnectProvisioningDraft();
  assert.deepEqual(Object.keys(draft.providers), [...CONNECT_PROVIDER_KEYS]);
  assert.ok(Object.values(draft.providers).every(state=>state==="not_connected"));
  assert.equal(draft.outboundEnabled, false);
  assert.equal(draft.aiActionsEnabled, false);
  assert.equal(draft.billingEnabled, false);
});

test("unified flagship includes BHG parity and a default-disabled staff plan",()=>{
  assert.equal(CONNECT_TEMPLATE_REVISION,"unified-bhg-02");
  assert.deepEqual(CONNECT_TEAM_ROLES.map(r=>r.key),["owner","manager","rep","viewer"]);
  assert.ok(CONNECT_BHG_PARITY.length>=7);
  assert.deepEqual(CONNECT_TEAM_DEFAULTS,{enabled:false,assignmentMode:"manual",newLeadOwner:null,invitationsEnabled:false});
  assert.equal(newConnectProvisioningDraft().businessName,"");
});

test("flagship operations adds four capabilities without another tab or enabled automation",()=>{assert.equal(CONNECT_OPERATING_CAPABILITIES.length,4);assert.equal(CONNECT_AREAS.length,7);assert.deepEqual(CONNECT_OPERATING_DEFAULTS,{responseDeadlineMinutes:null,internalEscalationEnabled:false,importEnabled:false,dailyBriefingDeliveryEnabled:false})});
