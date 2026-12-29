// Deterministic product behavior for verified, role-scoped facts. No messaging,
// scheduling or AI calls. Callers must obtain tenant authorization upstream.
export type Outcome = "won"|"lost"|null;
export type LeadFact = {
  clientId:string; id:string; owner:string|null; receivedAt:number;
  deadlineAt:number|null; responseAt:number|null; responseOwner:string|null;
  appointmentOwner:string|null; estimateOwner:string|null;
  outcome:Outcome; outcomeOwner:string|null; agreedCents:number|null;
  nextAction:string|null; stage:"new"|"contacted"|"estimate"|"won"|"lost"|"closed";
};
const valid=(n:number|null):n is number=>typeof n==="number"&&Number.isFinite(n);
export function leadAccountability(fact:LeadFact,now:number) {
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const closed=["closed","won","lost"].includes(fact.stage);
  const received=valid(fact.receivedAt)&&fact.receivedAt<=now;
  const response=received&&valid(fact.responseAt)&&fact.responseAt>=fact.receivedAt&&fact.responseAt<=now?fact.responseAt:null;
  const deadline=received&&valid(fact.deadlineAt)&&fact.deadlineAt>=fact.receivedAt?fact.deadlineAt:null;
  const missingOwner=!closed&&!fact.owner;
  const unconfigured=!closed&&response===null&&deadline===null;
  const overdue=!closed&&response===null&&deadline!==null&&deadline<=now;
  return {missingOwner,unconfigured,overdue,deadline,response,
    // A candidate for an internal escalation. Never send a customer/staff message here.
    escalationCandidate:overdue,needsAttention:missingOwner||overdue||(!closed&&!fact.nextAction)};
}

export type Coverage={responses:boolean;appointments:boolean;estimates:boolean;outcomes:boolean};
export function managerScorecard(clientId:string,facts:LeadFact[],members:string[],coverage:Coverage,now:number){
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const rows=Array.from(new Map(facts.filter(f=>f.clientId===clientId).map(f=>[f.id,f])).values());
  return [...new Set(members)].map(member=>{
    const responses=rows.filter(f=>f.responseOwner===member).flatMap(f=>{
      const response=leadAccountability(f,now).response;
      return response===null?[]:[(response-f.receivedAt)/60000];
    });
    const outcomes=rows.filter(f=>f.outcomeOwner===member&&f.outcome!==null);
    const wins=outcomes.filter(f=>f.outcome==="won");
    const losses=outcomes.filter(f=>f.outcome==="lost");
    const validMoney=wins.every(f=>Number.isSafeInteger(f.agreedCents)&&f.agreedCents!>=0);
    return {member,
      assignedOpen:rows.filter(f=>f.owner===member&&!["won","lost","closed"].includes(f.stage)).length,
      meanResponseMinutes:coverage.responses&&responses.length?Math.round(responses.reduce((a,b)=>a+b,0)/responses.length):null,
      verifiedResponses:coverage.responses?responses.length:null,
      appointments:coverage.appointments?rows.filter(f=>f.appointmentOwner===member).length:null,
      estimates:coverage.estimates?rows.filter(f=>f.estimateOwner===member).length:null,
      wins:coverage.outcomes?wins.length:null,losses:coverage.outcomes?losses.length:null,
      conversionPercent:coverage.outcomes&&outcomes.length?Math.round(100*wins.length/outcomes.length):null,
      bookedCents:coverage.outcomes&&validMoney?wins.reduce((sum,f)=>sum+f.agreedCents!,0):null};
  });
}
export function trekDailyPriorities(clientId:string,facts:LeadFact[],now:number){
  if(!Number.isFinite(now))throw new RangeError("Invalid clock");
  const rows=Array.from(new Map(facts.filter(f=>f.clientId===clientId).map(f=>[f.id,f])).values());
  const open=rows.filter(f=>!["won","lost","closed"].includes(f.stage));
  const assess=open.map(f=>({f,...leadAccountability(f,now)}));
  return {
    unassigned:assess.filter(f=>f.missingOwner).map(f=>f.f.id),
    overdue:assess.filter(f=>f.overdue).map(f=>f.f.id),
    openEstimates:open.filter(f=>f.stage==="estimate").map(f=>f.id),
    missingNextAction:open.filter(f=>!f.nextAction).map(f=>f.id),
    deadlineUnconfigured:assess.filter(f=>f.unconfigured).map(f=>f.f.id),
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
