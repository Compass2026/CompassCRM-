import test from "node:test";
import assert from "node:assert/strict";
import {leadAccountability,managerScorecard,trekDailyPriorities,previewContactImport} from "../src/lib/connect-sales-operations.ts";
const now=Date.parse("2026-12-29T16:00:00Z"),min=60000;
const base={clientId:"a",id:"first",owner:"rep",receivedAt:now-20*min,deadlineAt:now-5*min,responseAt:null,responseOwner:null,appointmentOwner:null,estimateOwner:null,outcome:null,outcomeOwner:null,agreedCents:null,nextAction:null,stage:"new"};
const coverage={responses:true,appointments:true,estimates:true,outcomes:true};
test("unassigned, due and unknown accountability are explicit, no automated send",()=>{
 const f=leadAccountability({...base,owner:null},now);
 assert.equal(f.overdue,true);assert.equal(f.missingOwner,true);assert.equal(f.escalationCandidate,true);
 const unknown=leadAccountability({...base,deadlineAt:null},now);
 assert.equal(unknown.unconfigured,true);assert.equal(unknown.overdue,false);
 assert.equal(leadAccountability({...base,responseAt:now-8*min},now).overdue,false);
 assert.equal(leadAccountability({...base,responseAt:now+min},now).overdue,true);
 assert.equal(leadAccountability({...base,responseAt:base.receivedAt-min},now).response,null);
 assert.equal(leadAccountability({...base,stage:"won"},now).overdue,false);
});
test("scorecard uses event-time attribution, correct denominator, unknown vs zero and tenant boundary",()=>{
 const facts=[{...base,owner:"other",responseAt:now-10*min,responseOwner:"rep",appointmentOwner:"rep",estimateOwner:"rep",outcome:"won",outcomeOwner:"rep",agreedCents:125000,stage:"won"},
 {...base,id:"lost",outcome:"lost",outcomeOwner:"rep",stage:"lost"},
 {...base,id:"unknown",stage:"closed"},
 {...base,id:"unassigned",owner:null},
 {...base,clientId:"b",id:"b",outcome:"won",outcomeOwner:"rep",agreedCents:900000,stage:"won"}];
 const [a,b]=managerScorecard("a",facts,["rep","other"],coverage,now);
 assert.equal(a.meanResponseMinutes,10);assert.equal(a.verifiedResponses,1);assert.equal(a.appointments,1);assert.equal(a.estimates,1);
 assert.equal(a.conversionPercent,50);assert.equal(a.bookedCents,125000);
 assert.equal(b.meanResponseMinutes,null);assert.equal(b.bookedCents,0);assert.equal(b.conversionPercent,null);
 assert.equal(managerScorecard("a",facts,["rep"],{...coverage,outcomes:false},now)[0].bookedCents,null);
 assert.equal(managerScorecard("a",[{...facts[0],agreedCents:null}],["rep"],coverage,now)[0].bookedCents,null);
});
test("daily priorities derive from the same scope and actual deadlines",()=>{
 const priorities=trekDailyPriorities("a",[{...base,owner:null},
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
