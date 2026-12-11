import test from 'node:test';
import assert from 'node:assert/strict';
import webhooks from 'twilio/lib/webhooks/webhooks.js';
import {createIncomingCall} from '../supabase/functions/client-incoming-call/handler.ts';
const ac='AC'+'a'.repeat(32), parent='CA'+'b'.repeat(32), child='CA'+'c'.repeat(32);
const base='https://example.test/functions/v1/client-incoming-call';
function fixture(){
 const rows={communication_accounts:[{client_id:'client',provider_account_sid:ac,provider:'twilio',status:'active'}],client_voice_settings:[{client_id:'client',enabled:true,forward_number:'+12025550102',forward_business_id:true,forward_screen_url:'https://handler.twilio.com/twiml/EH'+'a'.repeat(32)}],client_voice_calls:[]};
 const writes=[];
 const db={rows,writes,rpc:async(name,p)=>{if(name==='communication_subaccount_secrets')return {data:{auth_token:'token'}};writes.push(p); const c={id:'call',client_id:'client',direction:'inbound',provider_sid:p.p_sid,status:'ringing',from_number:p.p_from,to_number:p.p_to};rows.client_voice_calls.push(c);return {data:c};},from(table){let filters=[],update;const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},update(v){update=v;return q;},maybeSingle:async()=>({data:rows[table].find(r=>filters.every(f=>f(r)))}),then(resolve){const matches=rows[table].filter(r=>filters.every(f=>f(r)));if(update)matches.forEach(r=>Object.assign(r,update));return Promise.resolve({data:matches}).then(resolve);}};return q;}};
 return db;
}
const params={AccountSid:ac,CallSid:parent,From:'+12025550101',To:'+18005550100'};
function signed(route,p=params){const url=base+route;return new Request(url,{method:'POST',body:new URLSearchParams(p),headers:{'x-twilio-signature':webhooks.getExpectedTwilioSignature('token',url,p)}});}
const handler=db=>createIncomingCall(db,base,webhooks.validateRequest);
test('signed forwarding preserves original number while displaying the business number; no recording',async()=>{
 const db=fixture();const r=await handler(db)(signed('/incoming'));assert.equal(r.status,200);const body=await r.text();
 assert.match(body,/callerId="\+18005550100"/);assert.match(body,/>\+12025550102<\/Number>/);assert.match(body,/statusCallbackEvent="completed"/);assert.doesNotMatch(body,/record=/);
 assert.equal(db.writes[0].p_from,params.From);assert.equal(db.writes[0].p_to,params.To);
});
test('unsigned and altered-route requests cannot write or forward',async()=>{
 const db=fixture();const req=signed('/incoming');const r=await handler(db)(new Request(base+'/finished',{method:'POST',headers:req.headers,body:new URLSearchParams(params)}));assert.equal(r.status,403);assert.equal(db.writes.length,0);
 assert.equal((await handler(db)(new Request(base+'/incoming',{method:'POST',body:new URLSearchParams(params)}))).status,403);
});
test('logging failure uses provider fallback, not unlogged business-ID forwarding',async()=>{
 const db=fixture(),rpc=db.rpc;db.rpc=async(n,p)=>n==='client_voice_record_incoming'?{error:true}:rpc(n,p);
 const r=await handler(db)(signed('/incoming'));assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/<Dial/);
});
test('no-answer, canceled and busy child callbacks are visible on the original call, including duplicates',async()=>{
 for(const status of ['no-answer','canceled','busy','completed']){
  const db=fixture(),fn=handler(db);await fn(signed('/incoming'));
  const p={...params,CallSid:child,ParentCallSid:parent,CallStatus:status,CallDuration:'0'};
  assert.equal((await fn(signed('/status',p))).status,200);assert.equal(db.rows.client_voice_calls[0].status,status);
  await fn(signed('/status',p));assert.equal(db.rows.client_voice_calls.length,1);
  await fn(signed('/finished',{...params,DialCallStatus:status==='completed'?'no-answer':'completed',DialCallDuration:'1'}));
  assert.equal(db.rows.client_voice_calls[0].status,status);
 }
});
test('a callback cannot update another account or unrelated parent',async()=>{
 const db=fixture(),fn=handler(db);await fn(signed('/incoming'));
 assert.equal((await fn(signed('/status',{...params,CallSid:child,ParentCallSid:'CA'+'d'.repeat(32),CallStatus:'completed'}))).status,404);
 assert.equal((await fn(signed('/finished',{...params,AccountSid:'AC'+'e'.repeat(32),DialCallStatus:'completed'}))).status,403);
 assert.equal(db.rows.client_voice_calls[0].status,'ringing');
});
