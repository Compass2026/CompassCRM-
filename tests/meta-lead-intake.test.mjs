import {test} from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {createMetaLeadIntake} from "../supabase/functions/meta-lead-intake/handler.ts";
const key=Buffer.alloc(32,123), secret="whsec_"+key.toString("base64"), now=Date.parse("2026-12-29T22:00:00Z");
const ts=String(now/1000);
const body=(over={},evt={})=>({id:"evt_fixture_a",type:"lead.received",apiVersion:2,data:{object:{platform:"meta",accountId:"account_A",formId:"form_A",leadgenId:"lead_A",createdTime:"2026-12-29T21:00:00Z",publisherPlatform:"facebook",campaignId:"campaign_A",adId:"ad_A",isOrganic:false,fields:{full_name:"Fictional Person",email:"fixture@example.test",phone_number:"+15555550111"},...over}},...evt});
function request(payload,opts={}) {
  const raw=JSON.stringify(payload), headerId=opts.headerId??payload.id, timestamp=opts.ts??ts;
  let sig=createHmac("sha256",key).update(headerId+"."+timestamp+"."+raw).digest("base64");
  if(opts.invalid) sig=Buffer.alloc(32).toString("base64");
  return new Request("https://example.test/meta-lead-intake",{method:"POST",headers:{"content-type":"application/json","webhook-id":headerId,"webhook-timestamp":timestamp,"webhook-signature":"v1,"+sig},body:raw});
}
function fixture(opts={}) {
  const records=new Map(), deliveries=new Map();
  let writes=0;
  const binding={accountId:"account_A",formId:"form_A",clientId:"client_A",enabled:true};
  const store={async binding(a,f){return a===binding.accountId&&f===binding.formId?binding:null;},async save(lead){
    writes++;
    if(opts.down)throw Error("fake error");
    if(!binding.enabled)return "disabled";
    const key=lead.accountId+"|"+lead.formId+"|"+lead.leadgenId;
    const existing=records.get(key);
    if(deliveries.has(lead.deliveryId)&&deliveries.get(lead.deliveryId)!==key)return "conflict";
    if(existing){const {deliveryId:_a,...a}=existing;const {deliveryId:_b,...b}=lead;if(JSON.stringify(a)!==JSON.stringify(b))return "conflict";deliveries.set(lead.deliveryId,key);return "duplicate";}
    records.set(key,lead);deliveries.set(lead.deliveryId,key);return "saved";
  }};
  const handle=createMetaLeadIntake({store,secret,enabled:opts.enabled??true,now:()=>now});
  return {handle,records,binding,writes:()=>writes};
}
test("signed lead persisted for trusted binding, no event client scope or consent",async()=>{
 const f=fixture();const res=await f.handle(request(body({clientId:"other",consents:{sms:true}})));
 assert.equal(res.status,200);const l=[...f.records.values()][0];assert.equal(l.clientId,"client_A");assert.equal(l.campaignId,"campaign_A");assert.equal(l.email,"fixture@example.test");assert.equal(l.submittedAt,"2026-12-29T21:00:00.000Z");assert.equal("consents" in l,false);
});
test("disabled endpoint, invalid signature, stale delivery, mismatched event ID",async()=>{
 for(const [opts,p,rq,status] of [[{enabled:false},body(),{},503],[{},body(),{invalid:true},401],[{},body(),{ts:String(now/1000-301)},401],[{},body(),{headerId:"evt_wrong"},400]]){
   const f=fixture(opts);assert.equal((await f.handle(request(p,rq))).status,status);assert.equal(f.writes(),0);
 }
});
test("foreign account/form, disabled binding, and non-Meta blocked",async()=>{
 const f=fixture();for(const [p,status] of [[body({accountId:"other"}),403],[body({formId:"other"}),403],[body({platform:"google"}),422]])assert.equal((await f.handle(request(p))).status,status);
 f.binding.enabled=false;assert.equal((await f.handle(request(body()))).status,403);assert.equal(f.writes(),0);
});
test("webhook duplicates, late recovery and changed payload",async()=>{
 const f=fixture();assert.equal((await f.handle(request(body()))).status,200);
 assert.equal((await f.handle(request(body()))).status,200);
 assert.equal((await f.handle(request(body({}, {id:"evt_recovered"})))).status,200);
 assert.equal((await f.handle(request(body({adId:"changed"},{id:"evt_conflict"})))).status,409);
 assert.equal(f.records.size,1);
});
test("truncated, retained-content off, missing required fields, no time invention",async()=>{
 const f=fixture();for(const [p,status] of [[body({}, {dataTruncated:true}),503],[body({contentNotRetained:true}),503],[body({fields:{full_name:"Fixture"}}),503],[body({createdTime:null}),422]]) assert.equal((await f.handle(request(p))).status,status);assert.equal(f.writes(),0);
});
test("synthetic webhook test and provider store outage",async()=>{
 const f=fixture({down:true});assert.equal((await f.handle(request(body({}, {type:"webhook.test"})))).status,200);assert.equal(f.writes(),0);
 assert.equal((await f.handle(request(body()))).status,503);
});
test("oversize request rejected without store side effects",async()=>{
 const f=fixture();assert.equal((await f.handle(request(body({fields:{full_name:"x".repeat(35000)}})))).status,413);assert.equal(f.writes(),0);
});
test("unknown publisher remains unknown; old provider date preserved",async()=>{
 const f=fixture();assert.equal((await f.handle(request(body({publisherPlatform:null,createdTime:"2026-07-30T00:00:00Z"})))).status,200);
 const r=[...f.records.values()][0];assert.equal(r.publisherPlatform,null);assert.equal(r.submittedAt,"2026-07-30T00:00:00.000Z");
});
test("signed but wrong event version and missing data not stored",async()=>{
 const f=fixture();assert.equal((await f.handle(request(body({}, {apiVersion:1})))).status,400);
 assert.equal((await f.handle(request(body({}, {type:"message.received"})))).status,422);
 assert.equal(f.writes(),0);
});
