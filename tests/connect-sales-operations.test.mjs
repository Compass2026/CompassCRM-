import test from "node:test";
import assert from "node:assert/strict";
import {leadAccountability,responseClocks,customerResponseSummary,managerScorecard,trekDailyPriorities,previewContactImport} from "../src/lib/connect-sales-operations.ts";
const now=Date.parse("2026-12-29T16:00:00Z"),min=60000;
const base={clientId:"a",id:"first",owner:"rep",receivedAt:now-20*min,deadlineAt:now-5*min,outreach:[],outreachCoverage:"complete",assignmentCoverage:"complete",assignments:[{clientId:"a",inquiryId:"first",revision:1,assignedMemberId:"rep",assignedAt:now-20*min}],appointmentOwner:null,estimateOwner:null,outcome:null,outcomeOwner:null,agreedCents:null,nextAction:null,stage:"new"};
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
 {...base,id:"lost",assignments:[{...base.assignments[0],inquiryId:"lost"}],outcome:"lost",outcomeOwner:"rep",stage:"lost"},
 {...base,id:"unknown",assignments:[{...base.assignments[0],inquiryId:"unknown"}],stage:"closed"},
 {...base,id:"unassigned",owner:null,assignments:[]},
 {...base,clientId:"b",id:"b",outcome:"won",outcomeOwner:"rep",agreedCents:900000,stage:"won"}];
 const [a,b]=managerScorecard("a",facts,["rep","other"],coverage,now);
 assert.equal(a.meanAssignmentResponseMinutes,10);assert.equal(a.respondedAssignments,1);assert.equal(a.appointments,1);assert.equal(a.estimates,1);
 assert.equal(a.conversionPercent,50);assert.equal(a.bookedCents,125000);
 assert.equal(b.meanAssignmentResponseMinutes,null);assert.equal(b.bookedCents,0);assert.equal(b.conversionPercent,null);
 assert.equal(managerScorecard("a",facts,["rep"],{...coverage,outcomes:false},now)[0].bookedCents,null);
 assert.equal(managerScorecard("a",[{...facts[0],agreedCents:null}],["rep"],coverage,now)[0].bookedCents,null);
});
test("daily priorities derive from the same scope and actual deadlines",()=>{
 const priorities=trekDailyPriorities("a",[{...base,owner:null,assignments:[]},
 {...base,id:"estimate",stage:"estimate",deadlineAt:null,nextAction:"Call"},
 {...base,id:"closed",stage:"lost"},
 {...base,clientId:"b",id:"foreign",owner:null}],now);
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
const reassigned={...base,receivedAt:nine,deadlineAt:at(30),owner:"B",assignments:[assigned(1,"A",10),assigned(2,"B",25)],
  outreach:[
    receipt({receiptId:"auto-ack",purpose:"automatic_ack",actorKind:"automation",actorMemberId:null,occurredAt:at(1),verifiedAt:at(1)}),
    receipt({receiptId:"staff-alert",purpose:"internal_alert",actorKind:"automation",actorMemberId:null,occurredAt:at(2),verifiedAt:at(2),status:"verified_delivered"}),
    receipt({receiptId:"queued",actorMemberId:"A",occurredAt:at(15),verifiedAt:null,status:"queued"}),
    receipt({receiptId:"failed",actorMemberId:"A",occurredAt:at(20),verifiedAt:at(21),status:"failed"}),
    receipt({receiptId:"B-human",actorMemberId:"B",occurredAt:at(40),verifiedAt:at(41),assignmentRevision:2}),
  ]};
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
