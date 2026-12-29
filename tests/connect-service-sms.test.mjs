import { test } from "node:test";
import assert from "node:assert/strict";
import webhooks from "twilio/lib/webhooks/webhooks.js";
import { receiveServiceSms, sendServiceSms } from "../supabase/functions/connect-service-sms/handler.ts";

const b={id:"synthetic-binding-a",tenant:"synthetic-agency",accountSid:"AC"+"a".repeat(32),
  serviceSid:"MG"+"b".repeat(32),number:"+12025550101",
  inboundUrl:"https://example.invalid/functions/v1/connect-service-sms/inbound",
  statusUrl:"https://example.invalid/functions/v1/connect-service-sms/status",inboundEnabled:true};
const other={...b,id:"synthetic-binding-b",tenant:"synthetic-other",accountSid:"AC"+"c".repeat(32),
 serviceSid:"MG"+"d".repeat(32),number:"+12025550102"};
const token="synthetic-not-a-real-token", otherToken="other-synthetic-not-a-real-token";
const sid=n=>"SM"+String(n).padStart(32,"0");
const customer="+12025550110";
const inbound=(over={})=>({AccountSid:b.accountSid,MessagingServiceSid:b.serviceSid,
 MessageSid:sid(1),From:customer,To:b.number,Body:"Appointment time?",NumMedia:"0",...over});
const status=(over={})=>({AccountSid:b.accountSid,MessagingServiceSid:b.serviceSid,
 MessageSid:sid(2),From:b.number,To:customer,MessageStatus:"delivered",...over});
const validate=(t,s,u,p)=>webhooks.validateRequest(t,s,u,p);
function request(kind,p,{t=token,url=b[kind+"Url"],sig,body,route,forwardedHost}={}){
 const exact=new URL(url);
 return new Request("http://internal-edge.invalid"+(route??exact.pathname+exact.search),{method:"POST",
  headers:{"content-type":"application/x-www-form-urlencoded","x-twilio-signature":sig??webhooks.getExpectedTwilioSignature(t,url,p),...(forwardedHost?{"x-forwarded-host":forwardedHost}:{})},
  body:body??new URLSearchParams(p).toString()});
}
function setup(){
 const events=new Map(),receipts=[], tokenReads=[];
 const store={async binding(a){return [b,other].find(x=>x.accountSid===a)??null;},
 async authToken(a){tokenReads.push(a);return a===b.accountSid?token:a===other.accountSid?otherToken:null;},
 async recordInbound(e){const key=e.bindingId+"|"+e.sid;if(!events.has(key))events.set(key,e);},
 async recordReceipt(e){receipts.push(e);}};
 return {store,events,receipts,tokenReads,call:async(kind,p,o)=>receiveServiceSms(request(kind,p,o),kind,store,validate)};
}
test("official SDK validates original public callback; no reply; scoped, deduplicated incoming receipt",async()=>{
 const {call,events}=setup();
 const a=await call("inbound",inbound({FutureParam:"signed too"}),{forwardedHost:"attacker.invalid"});
 assert.equal(a.status,200);assert.match(await a.text(),/<Response><\/Response>/);
 assert.equal((await call("inbound",inbound({FutureParam:"signed too"}),{route:"/connect-service-sms/inbound"})).status,200);
 assert.equal(events.size,1);const [e]=events.values();
 assert.equal(e.bindingId,b.id);assert.equal(e.tenant,b.tenant);assert.equal(e.body,"Appointment time?");
});
test("tampered body, forged signature, alternate URL or duplicate keys cannot record events",async()=>{
 const {call,events}=setup();const p=inbound();
 assert.equal((await call("inbound",p,{sig:"forged"})).status,403);
 assert.equal((await call("inbound",p,{body:new URLSearchParams({...p,Body:"tampered"}).toString()})).status,403);
 assert.equal((await call("inbound",p,{route:"/wrong/inbound"})).status,403);
 assert.equal((await call("inbound",p,{url:b.inboundUrl+"?extra=1"})).status,403);
 assert.equal((await call("inbound",p,{body:new URLSearchParams(p).toString()+"&Body=duplicate"})).status,400);
 assert.equal(events.size,0);
});
test("account, service, destination and missing identity fail closed before reading credential",async()=>{
 const {call,events,tokenReads}=setup();
 for(const p of [inbound({AccountSid:other.accountSid}),inbound({MessagingServiceSid:other.serviceSid}),
  inbound({To:other.number}),inbound({AccountSid:"AC"+"0".repeat(32)}),inbound({MessagingServiceSid:undefined})]){
   assert.equal((await call("inbound",p)).status,403);
 }
 assert.equal(tokenReads.length,0);assert.equal(events.size,0);
 assert.equal((await call("inbound",inbound(),{t:otherToken})).status,403);
 assert.equal(events.size,0);
});
test("separate valid signed tenant binding never maps into internal Compass",async()=>{
 const {call,events}=setup();
 const p=inbound({AccountSid:other.accountSid,MessagingServiceSid:other.serviceSid,To:other.number});
 assert.equal((await call("inbound",p,{t:otherToken})).status,200);
 assert.equal([...events.values()][0].tenant,other.tenant);
 assert.equal([...events.values()][0].bindingId,other.id);
});
test("STOP dominates mismatched OptOutType; START transport signal is distinct; HELP records no auto-reply",async()=>{
 const {call,events}=setup();
 for(const [n,Body,OptOutType,kind,confirmed] of [[1,"STOP","START","STOP",false],
 [2,"START","START","START",true],[3,"START",undefined,"START",false],[4,"HELP","HELP","HELP",true],
 [5,"Please stop by tomorrow",undefined,null,false]]){
   const p=inbound({MessageSid:sid(n),Body});if(OptOutType)p.OptOutType=OptOutType;
   const r=await call("inbound",p);assert.equal(r.status,200);assert.doesNotMatch(await r.text(),/<Message/);
   const e=[...events.values()].at(-1);assert.equal(e.keyword,kind);assert.equal(e.keywordConfirmed,confirmed);
 }
});
test("signed accepted, delivered, failed receipts scoped by sender, service and remote destination",async()=>{
 const {call,receipts}=setup();
 for(const [i,MessageStatus] of ["accepted","delivered","failed"].entries()){
  assert.equal((await call("status",status({MessageSid:sid(i+10),MessageStatus,...(MessageStatus==="failed"?{ErrorCode:"21610"}:{})}))).status,200);
 }
 assert.deepEqual(receipts.map(x=>x.status),["accepted","delivered","failed"]);
 assert.equal(receipts.at(-1).errorCode,"21610");assert.equal(receipts.at(-1).tenant,b.tenant);
 assert.equal((await call("status",status({From:other.number}))).status,403);
 assert.equal((await call("status",status({MessagingServiceSid:other.serviceSid}))).status,403);
 assert.equal((await call("status",status({To:"invalid"}))).status,403);
 assert.equal(receipts.length,3);
});
test("malformed/multimedia events rejected; durable store error is retryable without data exposure",async()=>{
 const {call,store,events}=setup();assert.equal((await call("inbound",inbound({NumMedia:"1"}))).status,400);
 assert.equal((await call("inbound",inbound({OptOutType:"unknown"}))).status,400);
 store.recordInbound=async()=>{throw new Error("sensitive error");};
 const r=await call("inbound",inbound());assert.equal(r.status,500);assert.equal(await r.text(),"");
 assert.equal(events.size,0);
});
const intent={intentId:"synthetic-intent",bindingId:b.id,tenant:b.tenant,accountSid:b.accountSid,
 serviceSid:b.serviceSid,number:b.number,to:customer,body:"Appointment confirmed.",statusUrl:b.statusUrl};
function senderStore({enabled=false}={}){
 let claimed=false;const finishes=[];
 return {finishes,async claim(tenant,id){if(!enabled||tenant!==b.tenant||id!==intent.intentId)return {kind:"blocked"};
   if(claimed)return {kind:"already_claimed"};claimed=true;return {kind:"claimed",intent};},
 async finish(i,r){finishes.push({intent:i,result:r});}};
}
test("outbound disabled by default; foreign scope never calls fake provider",async()=>{
 let count=0;const fake=async()=>{count++;return {kind:"accepted",sid:sid(20)};};
 assert.deepEqual(await sendServiceSms(b.tenant,intent.intentId,senderStore(),fake),{kind:"blocked"});
 assert.deepEqual(await sendServiceSms(other.tenant,intent.intentId,senderStore({enabled:true}),fake),{kind:"blocked"});
 assert.equal(count,0);
});
test("manual stored intent claimed once; explicit provider rejection is not retried",async()=>{
 let calls=0;const store=senderStore({enabled:true});
 const fake=async()=>{calls++;return {kind:"rejected",code:"21610"};};
 assert.deepEqual(await sendServiceSms(b.tenant,intent.intentId,store,fake),{kind:"rejected",code:"21610"});
 assert.deepEqual(await sendServiceSms(b.tenant,intent.intentId,store,fake),{kind:"already_claimed"});
 assert.equal(calls,1);assert.equal(store.finishes.length,1);
});
test("timeouts and invalid receipts are uncertain and never retry; accepted receipt retained",async()=>{
 for(const outcome of ["throw","invalid","accepted"]){
 const store=senderStore({enabled:true});let calls=0;
 const fake=async()=>{calls++;if(outcome==="throw")throw new Error("timed out");return {kind:"accepted",sid:outcome==="invalid"?"bad":sid(30)};};
 const x=await sendServiceSms(b.tenant,intent.intentId,store,fake);
 assert.equal(x.kind,outcome==="accepted"?"accepted":"uncertain");
 assert.deepEqual(await sendServiceSms(b.tenant,intent.intentId,store,fake),{kind:"already_claimed"});
 assert.equal(calls,1);assert.equal(store.finishes.length,1);
 }
});
