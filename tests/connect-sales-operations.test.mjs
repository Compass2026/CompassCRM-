import test from "node:test";
import assert from "node:assert/strict";
import {intakeDisposition,leadAccountability,responseClocks,customerResponseSummary,managerScorecard,trekDailyPriorities,previewContactImport} from "../src/lib/connect-sales-operations.ts";
const now=Date.parse("2026-12-29T16:00:00Z"),min=60000;
const base={clientId:"a",id:"first",owner:"rep",receivedAt:now-20*min,deadlineAt:now-5*min,outreach:[],outreachCoverage:"complete",assignmentCoverage:"complete",assignments:[{clientId:"a",inquiryId:"first",revision:1,assignedMemberId:"rep",assignedAt:now-20*min}],appointmentOwner:null,estimateOwner:null,outcome:null,outcomeOwner:null,agreedCents:null,nextAction:null,stage:"new"};
// Each existing synthetic sales inquiry is explicitly reviewed. The helper
// constructs exact tenant/inquiry evidence when old tests vary record identity.
const classified=(fact,disposition="customer_demand",recordedAt=fact.receivedAt)=>({...fact,dispositionCoverage:"complete",
 dispositionHistory:[{clientId:fact.clientId,inquiryId:fact.id,revision:1,disposition,actorMemberId:"reviewer",recordedAt}]});
Object.assign(base,classified(base));
const coverage={responses:true,appointments:true,estimates:true,outcomes:true};
const receipt=(overrides={})=>({
 clientId:"a",inquiryId:"first",receiptId:"event-01",channel:"sms",direction:"outbound",
 purpose:"customer_outreach",actorKind:"human",actorMemberId:"rep",status:"verified_sent",occurredAt:now-10*min,verifiedAt:now-9*min,
 ...overrides,
});
test("unassigned, due and unknown accountability are explicit, no automated send",()=>{
 const f=leadAccountability({...base,owner:null},now);
 assert.equal(f.overdue,true);assert.equal(f.missingOwner,true);assert.equal(f.escalationCandidate,true);
 const unknown=leadAccountability({...base,deadlineAt:null},now);
 assert.equal(unknown.unconfigured,true);assert.equal(unknown.overdue,false);
 assert.equal(leadAccountability({...base,outreach:[receipt({occurredAt:now-8*min,verifiedAt:now-7*min})]},now).overdue,false);
 assert.equal(leadAccountability({...base,outreach:[receipt({occurredAt:now+min,verifiedAt:now+2*min})]},now).overdue,true);
 assert.equal(leadAccountability({...base,outreach:[receipt({occurredAt:base.receivedAt-min})]},now).response,null);
 assert.equal(leadAccountability({...base,stage:"won"},now).overdue,false);
});
test("scorecard uses event-time attribution, correct denominator, unknown vs zero and tenant boundary",()=>{
 const facts=[{...base,owner:"other",outreach:[receipt()],assignments:[...base.assignments,{clientId:"a",inquiryId:"first",revision:2,assignedMemberId:"other",assignedAt:now-5*min}],appointmentOwner:"rep",estimateOwner:"rep",outcome:"won",outcomeOwner:"rep",agreedCents:125000,stage:"won"},
 classified({...base,id:"lost",assignments:[{...base.assignments[0],inquiryId:"lost"}],outcome:"lost",outcomeOwner:"rep",stage:"lost"}),
 classified({...base,id:"unknown",assignments:[{...base.assignments[0],inquiryId:"unknown"}],stage:"closed"}),
 classified({...base,id:"unassigned",owner:null,assignments:[]}),
 classified({...base,clientId:"b",id:"b",outcome:"won",outcomeOwner:"rep",agreedCents:900000,stage:"won"})];
 const [a,b]=managerScorecard("a",facts,["rep","other"],coverage,now);
 assert.equal(a.meanAssignmentResponseMinutes,10);assert.equal(a.respondedAssignments,1);assert.equal(a.appointments,1);assert.equal(a.estimates,1);
 assert.equal(a.conversionPercent,50);assert.equal(a.bookedCents,125000);
 assert.equal(b.meanAssignmentResponseMinutes,null);assert.equal(b.bookedCents,0);assert.equal(b.conversionPercent,null);
 assert.equal(managerScorecard("a",facts,["rep"],{...coverage,outcomes:false},now)[0].bookedCents,null);
 assert.equal(managerScorecard("a",[{...facts[0],agreedCents:null}],["rep"],coverage,now)[0].bookedCents,null);
});
test("daily priorities derive from the same scope and actual deadlines",()=>{
 const priorities=trekDailyPriorities("a",[{...base,owner:null,assignments:[]},
 classified({...base,id:"estimate",stage:"estimate",deadlineAt:null,nextAction:"Call"}),
 classified({...base,id:"closed",stage:"lost"}),
 classified({...base,clientId:"b",id:"foreign",owner:null})],now);
 assert.deepEqual(priorities.unassigned,["first"]);
 assert.deepEqual(priorities.overdue,["first"]);
 assert.deepEqual(priorities.openEstimates,["estimate"]);
 assert.deepEqual(priorities.deadlineUnconfigured,["estimate"]);
});
test("import dry run validates and avoids same-batch or cross-tenant duplicate and conflict",()=>{
 const row={clientId:"a",name:"Sample",email:"person@example.test",phone:"+12025550123"};
 const result=previewContactImport("a",[row,{...row,email:" PERSON@example.test "},{...row,phone:"+12025550124"},
 {clientId:"b",name:"Other",email:"other@example.test",phone:null},{...row,name:"Invalid",email:null,phone:"bad"}],
 [{...row,clientId:"b"}]);
 assert.deepEqual(result.map(r=>r.status),["ready","duplicate","review_conflict","wrong_tenant","invalid"]);
});

const nine=Date.parse("2026-12-29T09:00:00Z");
const at=n=>nine+n*min;
const assigned=(revision,member,minutes)=>({clientId:"a",inquiryId:"first",revision,assignedMemberId:member,assignedAt:at(minutes)});
const reassigned=classified({...base,receivedAt:nine,deadlineAt:at(30),owner:"B",assignments:[assigned(1,"A",10),assigned(2,"B",25)],
  outreach:[
    receipt({receiptId:"auto-ack",purpose:"automatic_ack",actorKind:"automation",actorMemberId:null,occurredAt:at(1),verifiedAt:at(1)}),
    receipt({receiptId:"staff-alert",purpose:"internal_alert",actorKind:"automation",actorMemberId:null,occurredAt:at(2),verifiedAt:at(2),status:"verified_delivered"}),
    receipt({receiptId:"queued",actorMemberId:"A",occurredAt:at(15),verifiedAt:null,status:"queued"}),
    receipt({receiptId:"failed",actorMemberId:"A",occurredAt:at(20),verifiedAt:at(21),status:"failed"}),
    receipt({receiptId:"B-human",actorMemberId:"B",occurredAt:at(40),verifiedAt:at(41),assignmentRevision:2}),
  ]});
test("customer wait and assignment coaching have distinct immutable clocks",()=>{
 const {customer,coaching,assignmentHistoryComplete}=responseClocks(reassigned,at(60));
 assert.equal(assignmentHistoryComplete,true);
 assert.equal(customer.state,"verified");
 assert.equal(customer.minutes,40);
 assert.equal(customer.actorMemberId,"B");
 assert.equal(customer.receiptId,"B-human");
 assert.deepEqual(coaching.map(c=>[c.assignedMemberId,c.state,c.minutes]),[
   ["A","no_recorded_response",null],["B","verified",15],
 ]);
 const summary=customerResponseSummary("a",[reassigned],coverage,at(60));
 assert.equal(summary.meanCustomerWaitMinutes,40);
 assert.equal(summary.verifiedResponses,1);
 assert.equal(summary.noRecordedResponse,0);
 const [a,b]=managerScorecard("a",[reassigned],["A","B"],coverage,at(60));
 assert.equal(a.meanAssignmentResponseMinutes,null);
 assert.equal(a.respondedAssignments,0);
 assert.equal(a.assignmentsNoRecordedResponse,1);
 assert.equal(b.meanAssignmentResponseMinutes,15);
 assert.equal(b.respondedAssignments,1);
 assert.equal(b.assignmentsNoRecordedResponse,0);
 // Current reassignment does not retroactively credit today's owner C.
 const next={...reassigned,owner:"C",assignments:[...reassigned.assignments,assigned(3,"C",45)]};
 assert.deepEqual(responseClocks(next,at(60)).coaching.map(c=>[c.assignedMemberId,c.minutes]),[["A",null],["B",15],["C",null]]);
 assert.equal(responseClocks(next,at(60)).customer.minutes,40);
});
test("pre-send acceptance, missing receipts, inbound and unverified call intents are not outreach",()=>{
 const only=[];
 const rows=[
  receipt({receiptId:"accepted",actorMemberId:"A",status:"accepted",occurredAt:at(11),verifiedAt:null}),
  receipt({receiptId:"no-actor",actorMemberId:null,occurredAt:at(12),verifiedAt:at(12)}),
  receipt({receiptId:"wrong-direction",actorMemberId:"A",direction:"inbound",occurredAt:at(13),verifiedAt:at(13)}),
  receipt({receiptId:"call-intent",channel:"call",status:"queued",occurredAt:at(14),verifiedAt:null}),
  receipt({receiptId:"voice-sent-not-connected",channel:"call",status:"verified_sent",actorMemberId:"A",occurredAt:at(16),verifiedAt:at(16)}),
 ];
 const fact={...reassigned,outreach:[...only,...rows]};
 const clocks=responseClocks(fact,at(60));
 assert.equal(clocks.customer.firstAt,null);
 assert.equal(clocks.customer.state,"unknown");
 assert.ok(clocks.coaching.every(c=>c.minutes===null&&c.state==="unknown"));
 const accountability=leadAccountability(fact,at(60));
 assert.equal(accountability.overdue,false);
 assert.equal(accountability.escalationCandidate,false);
 assert.equal(accountability.needsAttention,true);
 assert.equal(accountability.responseCoverageUnknown,true);
});
test("partial coverage preserves an observed reply but cannot assert first-response duration or false overdue",()=>{
 const fact={...reassigned,outreachCoverage:"unknown"};
 const {customer,coaching}=responseClocks(fact,at(60));
 assert.equal(customer.state,"observed_not_first");
 assert.equal(customer.firstAt,at(40));
 assert.equal(customer.minutes,null);
 assert.equal(coaching[0].state,"unknown");
 assert.equal(coaching[1].state,"observed_not_first");
 assert.equal(leadAccountability(fact,at(60)).overdue,false);
 assert.equal(customerResponseSummary("a",[fact],coverage,at(60)).unknownCoverage,1);
 const [a,b]=managerScorecard("a",[fact],["A","B"],coverage,at(60));
 assert.equal(a.assignmentsNoRecordedResponse,0);
 assert.equal(a.assignmentsUnknown,1);
 assert.equal(a.responseCoverage,"unknown");
 assert.equal(b.meanAssignmentResponseMinutes,null);
 assert.equal(b.assignmentsUnknown,1);
 const blank=customerResponseSummary("a",[fact],{...coverage,responses:false},at(60));
 assert.equal(blank.verifiedResponses,null);
 assert.equal(blank.noRecordedResponse,null);
});
test("assignment gap or current-owner contradiction invalidates coaching without resetting customer SLA",()=>{
 const missing={...reassigned,assignments:[assigned(2,"B",25)]};
 const clocks=responseClocks(missing,at(60));
 assert.equal(clocks.customer.minutes,40);
 assert.equal(clocks.assignmentHistoryComplete,false);
 assert.equal(clocks.coaching[0].state,"unknown");
 const [a,b]=managerScorecard("a",[missing],["A","B"],coverage,at(60));
 assert.equal(a.respondedAssignments,null);
 assert.equal(b.assignmentsUnknown,null);
 assert.equal(b.responseCoverage,"unknown");
 const contradiction={...reassigned,owner:"C"};
 assert.equal(responseClocks(contradiction,at(60)).assignmentHistoryComplete,false);
});
test("scope, receipt identity, as-of clock, duplicate and conflict guards",()=>{
 const foreign=receipt({clientId:"b",receiptId:"foreign",actorMemberId:"A",occurredAt:at(11),verifiedAt:at(11)});
 const wrongLead=receipt({inquiryId:"another",receiptId:"foreign-lead",actorMemberId:"A",occurredAt:at(12),verifiedAt:at(12)});
 const before=receipt({receiptId:"pre-intake",occurredAt:at(-2),verifiedAt:at(-1)});
 const after=receipt({receiptId:"future",occurredAt:at(61),verifiedAt:at(62)});
 const exact={...reassigned,outreach:[...reassigned.outreach,foreign,wrongLead,before,after,reassigned.outreach.at(-1)]};
 assert.equal(responseClocks(exact,at(60)).customer.minutes,40);
 const contradictory={...exact,outreach:[...exact.outreach,{...reassigned.outreach.at(-1),actorMemberId:"A"}]};
 assert.equal(responseClocks(contradictory,at(60)).customer.state,"unknown");
 assert.equal(responseClocks(contradictory,at(60)).customer.firstAt,null);
 const unconfirmed={...reassigned,outreach:[receipt({occurredAt:at(11),verifiedAt:at(100),actorMemberId:"A"})]};
 assert.equal(responseClocks(unconfirmed,at(60)).customer.state,"unknown");
});
test("per-assignment intervals reject ambiguous boundary proof, allow an exact revision, and track a repeat rep separately",()=>{
 const ambiguous=receipt({actorMemberId:"B",occurredAt:at(25),verifiedAt:at(26)});
 const fact={...reassigned,outreach:[ambiguous]};
 assert.equal(responseClocks(fact,at(60)).customer.minutes,25);
 assert.equal(responseClocks(fact,at(60)).coaching[1].state,"unknown");
 assert.equal(responseClocks(fact,at(60)).coaching[1].minutes,null);
 const proven={...fact,outreach:[{...ambiguous,assignmentRevision:2}]};
 assert.equal(responseClocks(proven,at(60)).coaching[1].minutes,0);
 const repeated={...reassigned,owner:"A",assignments:[...reassigned.assignments,assigned(3,"A",45)],
 outreach:[...reassigned.outreach,receipt({receiptId:"A-later",actorMemberId:"A",occurredAt:at(55),verifiedAt:at(56),assignmentRevision:3})]};
 const clocks=responseClocks(repeated,at(60));
 assert.deepEqual(clocks.coaching.map(c=>[c.revision,c.assignedMemberId,c.minutes]),[[1,"A",null],[2,"B",15],[3,"A",10]]);
 assert.equal(clocks.customer.minutes,40);
});
test("never-contacted with complete records is distinct from unknown coverage; SLA due is independent of rep",()=>{
 const untouched={...reassigned,outreach:reassigned.outreach.slice(0,4)};
 assert.equal(responseClocks(untouched,at(60)).customer.state,"no_recorded_response");
 assert.equal(leadAccountability(untouched,at(60)).overdue,true);
 assert.equal(leadAccountability(untouched,at(60)).escalationCandidate,true);
 const unknown={...untouched,outreachCoverage:"unknown"};
 assert.equal(responseClocks(unknown,at(60)).customer.state,"unknown");
 assert.equal(leadAccountability(unknown,at(60)).overdue,false);
 assert.equal(leadAccountability(unknown,at(60)).escalationCandidate,false);
});

test("valid intake plus delivered internal owner alert is not demand; triage and genuine overdue stay separate",()=>{
 const intake=(id,clientId="a")=>({...base,id,clientId,owner:"rep",assignments:[{clientId,inquiryId:id,revision:1,assignedMemberId:"rep",assignedAt:base.receivedAt}],
  dispositionHistory:[],dispositionCoverage:"complete",
  outreach:[receipt({clientId,inquiryId:id,receiptId:"owner-alert-"+id,purpose:"internal_alert",actorKind:"automation",actorMemberId:null,status:"verified_delivered"})]});
 // All four are genuine raw intake records. A vendor alert and an
 // inconsistency (recorded sale) cannot turn a vendor into customer demand.
 const vendor=classified({...intake("vendor"),stage:"won",outcome:"won",outcomeOwner:"rep",appointmentOwner:"rep",estimateOwner:"rep",agreedCents:999999},"vendor_solicitation");
 const triage=intake("triage");
 const nonSales=classified(intake("other"),"other_non_sales");
 const buyer=classified(intake("buyer"));
 const foreign=classified(intake("other-tenant","b"));
 const facts=[vendor,triage,nonSales,buyer,foreign];
 assert.equal(responseClocks(vendor,now).customer.state,"not_applicable");
 assert.equal(responseClocks(vendor,now).coaching.length,0);
 assert.equal(leadAccountability(vendor,now).overdue,false);
 assert.equal(leadAccountability(vendor,now).needsAttention,false);
 assert.equal(responseClocks(triage,now).customer.state,"unknown");
 assert.equal(leadAccountability(triage,now).triageRequired,true);
 assert.equal(leadAccountability(triage,now).deadline,null);
 assert.equal(leadAccountability(triage,now).escalationCandidate,false);
 assert.equal(leadAccountability(triage,now).needsAttention,true);
 assert.equal(responseClocks(buyer,now).customer.state,"no_recorded_response");
 assert.equal(leadAccountability(buyer,now).overdue,true);
 assert.equal(leadAccountability(buyer,now).escalationCandidate,true);
 const summary=customerResponseSummary("a",facts,coverage,now);
 assert.equal(summary.rawIntakeCount,4);
 assert.equal(summary.customerDemandCount,1);
 assert.equal(summary.triageRequiredCount,1);
 assert.equal(summary.nonSalesCount,2);
 assert.equal(summary.noRecordedResponse,1);
 assert.equal(summary.verifiedResponses,0);
 const [card]=managerScorecard("a",facts,["rep"],coverage,now);
 assert.equal(card.assignmentsNoRecordedResponse,1);
 assert.equal(card.wins,0);
 assert.equal(card.bookedCents,0);
 assert.equal(card.appointments,0);
 assert.equal(card.estimates,0);
 assert.equal(card.assignedOpen,1);
 const priorities=trekDailyPriorities("a",facts,now);
 assert.deepEqual(priorities.triageRequired,["triage"]);
 assert.deepEqual(priorities.overdue,["buyer"]);
 assert.deepEqual(priorities.missingNextAction,["buyer"]);
 // Pure projection does not consume/remove evidence or mutate original rows.
 assert.equal(vendor.outreach[0].status,"verified_delivered");
 assert.equal(vendor.dispositionHistory[0].actorMemberId,"reviewer");
 assert.equal(facts.length,5);
});
test("disposition history is scoped, append-only, as-of, and missing/malformed evidence is triage",()=>{
 const first=classified(base,"vendor_solicitation");
 const a=first.dispositionHistory[0];
 const revised={...first,dispositionHistory:[a,{...a,revision:2,disposition:"customer_demand",recordedAt:now-min}]};
 assert.equal(intakeDisposition(revised,now), "customer_demand");
 assert.equal(intakeDisposition(revised,now-2*min), "vendor_solicitation");
 assert.equal(leadAccountability(revised,now).overdue,true);
 assert.equal(intakeDisposition({...first,dispositionHistory:[a,{...a,clientId:"b",disposition:"customer_demand"}]},now), "vendor_solicitation");
 for(const invalid of [
  {...base,dispositionHistory:undefined}, {...base,dispositionCoverage:"unknown"},
  {...first,dispositionHistory:[{...a,revision:2}]},
  {...first,dispositionHistory:[a,{...a,disposition:"customer_demand"}]},
  {...first,dispositionHistory:[{...a,actorMemberId:""}]},
  {...first,dispositionHistory:[{...a,inquiryId:"foreign"}]},
  {...first,dispositionHistory:[{...a,recordedAt:base.receivedAt-min}]},
 ]){
  assert.equal(intakeDisposition(invalid,now),"unclassified");
  assert.equal(leadAccountability(invalid,now).escalationCandidate,false);
  assert.equal(responseClocks(invalid,now).customer.state,"unknown");
 }
});
