// Deterministic product behavior for verified, role-scoped facts. No messaging,
// scheduling or AI calls. Callers must obtain tenant authorization upstream.
export type Outcome = "won"|"lost"|null;
export type EvidenceCoverage = "complete"|"unknown";
export type OutreachReceipt = {
  clientId:string; inquiryId:string; receiptId:string;
  // Normalized from persisted server/provider receipts, never UI labels or a draft.
  channel:"sms"|"email"|"call";
  direction:"outbound"|"inbound";
  purpose:"customer_outreach"|"automatic_ack"|"internal_alert"|"unknown";
  actorKind:"human"|"automation"|"unknown";
  actorMemberId:string|null;
  status:"verified_sent"|"verified_delivered"|"verified_connected"|"accepted"|"queued"|"failed"|"unknown";
  occurredAt:number; verifiedAt:number|null;
  // Optional immutable assignment revision captured when outreach occurred.
  assignmentRevision?:number;
};
export type AssignmentFact = {
  clientId:string; inquiryId:string; revision:number; assignedMemberId:string|null; assignedAt:number;
};
/** Sales eligibility is a reviewed disposition, not intake validity, a stage,
 * an owner alert, or a receipt. No classification means triage required. */
export type IntakeDisposition = "customer_demand"|"vendor_solicitation"|"other_non_sales"|"unclassified";
export type IntakeDispositionFact = {
  clientId:string; inquiryId:string; revision:number; disposition:IntakeDisposition;
  actorMemberId:string; recordedAt:number;
};
export type LeadFact = {
  clientId:string; id:string; owner:string|null; receivedAt:number;
  deadlineAt:number|null;
  // Read from a separately authorized append-only ledger. Omitted/partial
  // history never implies a qualified sales inquiry.
  dispositionHistory?:readonly IntakeDispositionFact[];
  dispositionCoverage?:EvidenceCoverage;
  outreach:OutreachReceipt[];
  outreachCoverage:EvidenceCoverage;
  assignments:AssignmentFact[];
  assignmentCoverage:EvidenceCoverage;
  appointmentOwner:string|null; estimateOwner:string|null;
  outcome:Outcome; outcomeOwner:string|null; agreedCents:number|null;
  nextAction:string|null; stage:"new"|"contacted"|"estimate"|"won"|"lost"|"closed";
};
const valid=(n:number|null):n is number=>typeof n==="number"&&Number.isFinite(n);
const nonblank=(s:string|null|undefined):s is string=>typeof s==="string"&&!!s.trim();
const minutes=(start:number,end:number)=> (end-start)/60000;
const dispositions:readonly IntakeDisposition[]=["customer_demand","vendor_solicitation","other_non_sales","unclassified"];
/** Fail closed on missing/gapped/contradictory evidence. Ignore unrelated
 * clients/inquiries and future events for an as-of assessment. Authorization
 * and actor membership must be established by the trusted server projection. */
export function intakeDisposition(fact:LeadFact,now:number):IntakeDisposition {
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  if(!valid(fact.receivedAt)||fact.receivedAt>now||fact.dispositionCoverage!=="complete")return "unclassified";
  const matching=(fact.dispositionHistory??[]).filter(row=>row.clientId===fact.clientId&&row.inquiryId===fact.id);
  if(matching.some(row=>!valid(row.recordedAt)))return "unclassified";
  const rows=matching.filter(row=>row.recordedAt<=now).sort((a,b)=>a.revision-b.revision);
  let prior:IntakeDispositionFact|undefined;
  for(const row of rows){
    if(!Number.isSafeInteger(row.revision)||!nonblank(row.actorMemberId)||!dispositions.includes(row.disposition)
      ||row.recordedAt<fact.receivedAt)return "unclassified";
    if(prior?.revision===row.revision){
      if(prior.disposition!==row.disposition||prior.actorMemberId!==row.actorMemberId||prior.recordedAt!==row.recordedAt)
        return "unclassified";
      continue;
    }
    if(row.revision!==(prior?.revision??0)+1||(prior&&row.recordedAt<prior.recordedAt))return "unclassified";
    prior=row;
  }
  return prior?.disposition??"unclassified";
}


function sameReceipt(a:OutreachReceipt,b:OutreachReceipt) {
  return a.channel===b.channel&&a.direction===b.direction&&a.purpose===b.purpose&&
    a.actorKind===b.actorKind&&a.actorMemberId===b.actorMemberId&&a.status===b.status&&
    a.occurredAt===b.occurredAt&&a.verifiedAt===b.verifiedAt&&a.assignmentRevision===b.assignmentRevision;
}

// Only a single, identity-matched canonical receipt counts. Accepted or queued,
// failed, unknown, provider-less, auto acknowledgements, internal alerts and
// inbound messages are not evidence of a human reaching out to the customer.
// A legacy provider row/portal actor by itself is not a staffed receipt: the
// server projection must prove the exact inquiry, customer purpose and member
// mapping, and the verified send/connection event-time. Imported thread copies
// and voice intent creation therefore cannot be promoted by this helper.
function scopedReceipts(fact:LeadFact,now:number){
  const byId=new Map<string,OutreachReceipt>();
  const conflicts=new Set<string>();
  let unresolved=false;
  const possibleHumanOutreach=(row:OutreachReceipt)=>row.direction==="outbound"&&
    (row.purpose==="customer_outreach"||row.purpose==="unknown")&&row.actorKind!=="automation"&&
    row.status!=="queued"&&row.status!=="failed";
  for(const row of fact.outreach){
    if(row.clientId!==fact.clientId||row.inquiryId!==fact.id)continue;
    if(valid(row.occurredAt)&&row.occurredAt<fact.receivedAt)continue;
    if(!nonblank(row.receiptId)){if(possibleHumanOutreach(row))unresolved=true;continue;}
    const key=row.channel+":"+row.receiptId;
    const prior=byId.get(key);
    if(prior&&!sameReceipt(prior,row))conflicts.add(key);
    else if(!prior)byId.set(key,row);
  }
  const eligible=[...byId.entries()].flatMap(([key,row])=>{
    const verifiedStatus=row.channel==="call"?row.status==="verified_connected":
      (row.channel==="sms"||row.channel==="email")&&(row.status==="verified_sent"||row.status==="verified_delivered");
    if(conflicts.has(key)||!verifiedStatus||row.direction!=="outbound"||
      row.purpose!=="customer_outreach"||row.actorKind!=="human"||!nonblank(row.actorMemberId)||
      !valid(row.occurredAt)||!valid(row.verifiedAt)||row.occurredAt<fact.receivedAt||
      row.occurredAt>row.verifiedAt||row.verifiedAt>now){
      // A provider acceptance, missing actor/source evidence or uncertain outcome
      // is not outreach, but also cannot prove the absence of outreach.
      if(possibleHumanOutreach(row)&&(!valid(row.occurredAt)||row.occurredAt<=now))unresolved=true;
      return [];
    }
    return [row];
  }).sort((a,b)=>a.occurredAt-b.occurredAt||a.receiptId.localeCompare(b.receiptId));
  return {eligible,complete:conflicts.size===0&&!unresolved&&fact.outreachCoverage==="complete"};
}
function scopedAssignments(fact:LeadFact,now:number){
  const rows=fact.assignments.filter(a=>a.clientId===fact.clientId&&a.inquiryId===fact.id)
    .sort((a,b)=>a.revision-b.revision);
  // A partial, contradictory or malformed ledger may omit reassignment. It
  // cannot support an authoritative coaching duration or no-response count.
  const unique:AssignmentFact[]=[];
  let coherent=true;
  for(const a of rows){
    const previous=unique.at(-1);
    if(previous?.revision===a.revision){
      if(previous.assignedAt!==a.assignedAt||previous.assignedMemberId!==a.assignedMemberId)coherent=false;
      continue;
    }
    if(!Number.isSafeInteger(a.revision)||a.revision!==(previous?.revision??0)+1||
      !valid(a.assignedAt)||a.assignedAt<fact.receivedAt||a.assignedAt>now||
      (previous&&a.assignedAt<previous.assignedAt)||
      (a.assignedMemberId!==null&&!nonblank(a.assignedMemberId)))coherent=false;
    unique.push(a);
  }
  // Compare the ledger's final event to the canonical saved owner. Never
  // back-date a change based on the value of the current owner.
  if((unique.at(-1)?.assignedMemberId??null)!==fact.owner)coherent=false;
  return {rows:unique,complete:fact.assignmentCoverage==="complete"&&coherent};
}

type ClockState="verified"|"observed_not_first"|"no_recorded_response"|"unknown"|"not_applicable";
type Clock={state:ClockState; firstAt:number|null; minutes:number|null; actorMemberId:string|null; receiptId:string|null};
function responseClock(first:OutreachReceipt|undefined,complete:boolean,start:number):Clock{
  if(!first)return {state:complete?"no_recorded_response":"unknown",firstAt:null,minutes:null,actorMemberId:null,receiptId:null};
  return {
    state:complete?"verified":"observed_not_first",
    firstAt:first.occurredAt,minutes:complete?minutes(start,first.occurredAt):null,
    actorMemberId:first.actorMemberId,receiptId:first.receiptId,
  };
}

/** Two clocks, never reset or credit the customer wait clock on reassignment.
 * Coaching measures one interval per assignment; a receipt can satisfy at most
 * one interval for its own actor. No-response denotes no recorded evidence
 * across a complete source window, not a claim about off-platform activity.
 */
export function responseClocks(fact:LeadFact,now:number){
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const disposition=intakeDisposition(fact,now);
  if(disposition!=="customer_demand"){
    const customer:Clock={state:disposition==="unclassified"?"unknown":"not_applicable",firstAt:null,minutes:null,actorMemberId:null,receiptId:null};
    const coaching:Array<Clock & {revision:number;assignedMemberId:string;assignedAt:number;endedAt:number|null}>=[];
    return {customer,coaching,assignmentHistoryComplete:false,disposition};
  }
  const validIntake=valid(fact.receivedAt)&&fact.receivedAt<=now;
  const receipts=scopedReceipts(fact,now);
  const assignments=scopedAssignments(fact,now);
  const customer=responseClock(validIntake?receipts.eligible[0]:undefined,validIntake&&receipts.complete,fact.receivedAt);
  const coaching=assignments.rows.flatMap((a,i)=>{
    if(!nonblank(a.assignedMemberId))return [];
    const end=assignments.rows[i+1]?.assignedAt??null;
    // Assignment intervals are half open. At identical timestamps or exact
    // reassignment boundaries, actor/revision evidence must disambiguate.
    const first=assignments.complete&&validIntake?receipts.eligible.find(r=>{
      if(r.actorMemberId!==a.assignedMemberId||r.occurredAt<a.assignedAt||
        (end!==null&&r.occurredAt>end))return false;
      if(r.assignmentRevision!==undefined)return r.assignmentRevision===a.revision;
      if((r.occurredAt===a.assignedAt&&i>0)||r.occurredAt===end)return false;
      return true;
    }):undefined;
    // If a candidate outreach at the reassignment boundary lacks a revision,
    // no verified coaching duration is asserted, nor is a false "no response".
    const ambiguous=assignments.complete&&validIntake&&
      receipts.eligible.some(r=>{
        if(r.actorMemberId!==a.assignedMemberId||r.occurredAt<a.assignedAt||
          (end!==null&&r.occurredAt>end))return false;
        const boundary=(r.occurredAt===a.assignedAt&&i>0)||r.occurredAt===end;
        if(boundary&&r.assignmentRevision===undefined)return true;
        // An explicit adjacent revision resolves a timestamp tie. A mismatched
        // revision strictly inside this interval is contradictory evidence.
        return !boundary&&r.assignmentRevision!==undefined&&r.assignmentRevision!==a.revision;
      });
    const clock=responseClock(first,validIntake&&assignments.complete&&receipts.complete&&!ambiguous,a.assignedAt);
    return [{revision:a.revision,assignedMemberId:a.assignedMemberId,assignedAt:a.assignedAt,endedAt:end,...clock}];
  });
  return {customer,coaching,assignmentHistoryComplete:assignments.complete&&validIntake,disposition};
}

export function leadAccountability(fact:LeadFact,now:number) {
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const disposition=intakeDisposition(fact,now);
  const triageRequired=disposition==="unclassified";
  if(disposition!=="customer_demand"){
    // Preserve raw intake and receipts elsewhere; this is classification triage,
    // not a sales callback, and no deadline/escalation can be inferred.
    return {disposition,triageRequired,missingOwner:false,unconfigured:false,overdue:false,
      deadline:null,response:null,responseCoverageUnknown:triageRequired,escalationCandidate:false,needsAttention:triageRequired};
  }
  const closed=["closed","won","lost"].includes(fact.stage);
  const received=valid(fact.receivedAt)&&fact.receivedAt<=now;
  const {customer}=responseClocks(fact,now);
  const response=customer.firstAt;
  const deadline=received&&valid(fact.deadlineAt)&&fact.deadlineAt>=fact.receivedAt?fact.deadlineAt:null;
  const missingOwner=!closed&&!fact.owner;
  const unconfigured=!closed&&response===null&&deadline===null;
  const responseCoverageUnknown=!closed&&customer.state==="unknown";
  const overdue=!closed&&customer.state==="no_recorded_response"&&deadline!==null&&deadline<=now;
  return {disposition,triageRequired,missingOwner,unconfigured,overdue,deadline,response,responseCoverageUnknown,
    // A candidate for an internal escalation only with complete evidence.
    escalationCandidate:overdue,needsAttention:missingOwner||overdue||responseCoverageUnknown||(!closed&&!fact.nextAction)};
}

export type Coverage={responses:boolean;appointments:boolean;estimates:boolean;outcomes:boolean};
function scopedLeads(clientId:string,facts:LeadFact[]){
  return Array.from(new Map(facts.filter(f=>f.clientId===clientId).map(f=>[f.id,f])).values());
}
const mean=(marks:number[])=>marks.length?Math.round(marks.reduce((a,b)=>a+b,0)/marks.length):null;

export function customerResponseSummary(clientId:string,facts:LeadFact[],coverage:Coverage,now:number){
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const all=scopedLeads(clientId,facts);
  const classified=all.map(f=>({fact:f,disposition:intakeDisposition(f,now)}));
  const rows=classified.filter(r=>r.disposition==="customer_demand").map(r=>({fact:r.fact,clock:responseClocks(r.fact,now).customer}));
  const exact=rows.filter(r=>r.clock.state==="verified");
  return {
    rawIntakeCount:all.length,
    customerDemandCount:rows.length,
    triageRequiredCount:classified.filter(r=>r.disposition==="unclassified").length,
    nonSalesCount:classified.filter(r=>r.disposition==="vendor_solicitation"||r.disposition==="other_non_sales").length,
    meanCustomerWaitMinutes:coverage.responses?mean(exact.flatMap(r=>r.clock.minutes===null?[]:[r.clock.minutes])):null,
    verifiedResponses:coverage.responses?exact.length:null,
    noRecordedResponse:coverage.responses?rows.filter(r=>r.clock.state==="no_recorded_response").length:null,
    unknownCoverage:coverage.responses?rows.filter(r=>r.clock.state==="unknown"||r.clock.state==="observed_not_first").length:rows.length,
    observedResponseMissingFirst:rows.filter(r=>r.clock.state==="observed_not_first").length,
  };
}

export function managerScorecard(clientId:string,facts:LeadFact[],members:string[],coverage:Coverage,now:number){
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const rows=scopedLeads(clientId,facts).filter(f=>intakeDisposition(f,now)==="customer_demand");
  const clocks=rows.map(f=>responseClocks(f,now));
  const completeAssignments=clocks.every(c=>c.assignmentHistoryComplete);
  return [...new Set(members)].map(member=>{
    const coached=clocks.flatMap(c=>c.coaching.filter(a=>a.assignedMemberId===member));
    const verified=coached.filter(a=>a.state==="verified");
    const outcomes=rows.filter(f=>f.outcomeOwner===member&&f.outcome!==null);
    const wins=outcomes.filter(f=>f.outcome==="won");
    const losses=outcomes.filter(f=>f.outcome==="lost");
    const validMoney=wins.every(f=>Number.isSafeInteger(f.agreedCents)&&f.agreedCents!>=0);
    return {member,
      assignedOpen:rows.filter(f=>f.owner===member&&!["won","lost","closed"].includes(f.stage)).length,
      meanAssignmentResponseMinutes:coverage.responses?mean(verified.flatMap(r=>r.minutes===null?[]:[r.minutes])):null,
      respondedAssignments:coverage.responses&&completeAssignments?verified.length:null,
      assignmentsNoRecordedResponse:coverage.responses&&completeAssignments?coached.filter(a=>a.state==="no_recorded_response").length:null,
      assignmentsUnknown:coverage.responses&&completeAssignments?coached.filter(a=>a.state==="unknown"||a.state==="observed_not_first").length:null,
      responseCoverage:coverage.responses&&completeAssignments&&coached.every(a=>a.state==="verified"||a.state==="no_recorded_response")?"complete" as const:"unknown" as const,
      appointments:coverage.appointments?rows.filter(f=>f.appointmentOwner===member).length:null,
      estimates:coverage.estimates?rows.filter(f=>f.estimateOwner===member).length:null,
      wins:coverage.outcomes?wins.length:null,losses:coverage.outcomes?losses.length:null,
      conversionPercent:coverage.outcomes&&outcomes.length?Math.round(100*wins.length/outcomes.length):null,
      bookedCents:coverage.outcomes&&validMoney?wins.reduce((sum,f)=>sum+f.agreedCents!,0):null};
  });
}
export function trekDailyPriorities(clientId:string,facts:LeadFact[],now:number){
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const rows=scopedLeads(clientId,facts);
  const triageRequired=rows.filter(f=>intakeDisposition(f,now)==="unclassified").map(f=>f.id);
  const open=rows.filter(f=>intakeDisposition(f,now)==="customer_demand"&&!["won","lost","closed"].includes(f.stage));
  const assess=open.map(f=>({f,...leadAccountability(f,now)}));
  return {
    triageRequired,
    unassigned:assess.filter(f=>f.missingOwner).map(f=>f.f.id),
    overdue:assess.filter(f=>f.overdue).map(f=>f.f.id),
    openEstimates:open.filter(f=>f.stage==="estimate").map(f=>f.id),
    missingNextAction:open.filter(f=>!f.nextAction).map(f=>f.id),
    deadlineUnconfigured:assess.filter(f=>f.unconfigured).map(f=>f.f.id),
    responseCoverageUnknown:assess.filter(f=>f.responseCoverageUnknown).map(f=>f.f.id),
  };
}
// Dry-run import identity check. No consent creation or contact mutation.
// Match only exact normalized identifiers inside the requested tenant.
export type ImportContact={clientId:string;name:string;email:string|null;phone:string|null};
export function previewContactImport(clientId:string,rows:ImportContact[],existing:ImportContact[]){
 const clean=(r:ImportContact)=>({name:r.name.trim(),email:r.email?.trim().toLowerCase()||null,phone:r.phone?.trim()||null});
 const known=existing.filter(r=>r.clientId===clientId).map(clean);
 return rows.map((r,index)=>{
   if(r.clientId!==clientId)return {index,status:"wrong_tenant" as const};
   const c=clean(r);
   if(!c.name||c.name.length>200||(!c.email&&!c.phone)||
      (c.email!==null&&(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)||c.email.length>254))||
      (c.phone!==null&&!/^\+[1-9][0-9]{7,14}$/.test(c.phone)))return {index,status:"invalid" as const};
   const matches=known.filter(k=>(c.email!==null&&k.email===c.email)||(c.phone!==null&&k.phone===c.phone));
   if(matches.length>1||matches.some(k=>c.phone&&k.phone&&c.phone!==k.phone||c.email&&k.email&&c.email!==k.email))
      return {index,status:"review_conflict" as const};
   if(matches.length===1)return {index,status:"duplicate" as const};
   known.push(c);return {index,status:"ready" as const};
 });
}
