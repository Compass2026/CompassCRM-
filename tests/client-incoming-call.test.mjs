import test from 'node:test';
import assert from 'node:assert/strict';
import webhooks from 'twilio/lib/webhooks/webhooks.js';
import {createIncomingCall} from '../supabase/functions/client-incoming-call/handler.ts';
const ac='AC'+'a'.repeat(32), parent='CA'+'b'.repeat(32), child='CA'+'c'.repeat(32);
const base='https://example.test/functions/v1/client-incoming-call';
function fixture(){
 const rows={crm_lite_settings:[{client_id:'client',display_name:'Example & Co'}],communication_accounts:[{client_id:'client',provider_account_sid:ac,provider:'twilio',status:'active'}],client_voice_settings:[{client_id:'client',enabled:true,forward_number:'+12025550102',forward_business_id:true,forward_screen_url:'https://handler.twilio.com/twiml/EH'+'a'.repeat(32)}],client_voice_calls:[]};
 const writes=[];
 const db={rows,writes,rpc:async(name,p)=>{if(name==='communication_subaccount_secrets')return {data:{auth_token:'token',api_key:'key',api_secret:'secret'}};writes.push(p); const c={id:'call',client_id:'client',direction:'inbound',recording_consent:'not_requested',provider_sid:p.p_sid,status:'ringing',from_number:p.p_from,to_number:p.p_to};rows.client_voice_calls.push(c);return {data:c};},from(table){let filters=[],update;const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},is(k,v){filters.push(r=>(r[k]??null)===v);return q;},update(v){update=v;return q;},maybeSingle:async()=>({data:rows[table].find(r=>filters.every(f=>f(r)))}),then(resolve){const matches=rows[table].filter(r=>filters.every(f=>f(r)));if(update)matches.forEach(r=>Object.assign(r,update));return Promise.resolve({data:matches}).then(resolve);}};return q;}};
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

function forwardRecording(){
 const db=fixture(), events=[];
 const settings=db.rows.client_voice_settings[0];
 Object.assign(settings,{recording_enabled:true,mobile_recording_enabled:true});
 const fn=createIncomingCall(db,base,webhooks.validateRequest,async(url,o)=>{
   events.push({url,method:o.method,body:new URLSearchParams(o.body)});
   return Response.json(o.method==='GET'?{sid:child,account_sid:ac,parent_call_sid:parent,direction:'outbound-dial',to:settings.forward_number}:{sid:'RE'+'1'.repeat(32)});
 });
 const result=(digit)=>fn(signed('/permission?call=call',{...params,Digits:digit}));
 const second=(digit)=>fn(signed('/screen-result?call=call',{...params,CallSid:child,To:settings.forward_number,Digits:digit}));
 return {fn,db,events,settings,result,second};
}
test('forwarding only records after two signed decisions and verification of the dialed leg',async()=>{
 const f=forwardRecording();
 const prompt=await (await f.fn(signed('/incoming'))).text();
 assert.match(prompt,/recording and transcription/);assert.match(prompt,/actionOnEmptyResult="true"/);
 assert.doesNotMatch(prompt,/<Dial|record=/);
 const dial=await (await f.result('1')).text();
 assert.match(dial,/screen\?call=call/);assert.match(dial,/callerId="\+18005550100"/);
 assert.doesNotMatch(dial,/record=/);
 const screen=await (await f.fn(signed('/screen?call=call',{...params,To:f.settings.forward_number,CallSid:child}))).text();
 assert.match(screen,/Example &amp; Co business call/);assert.equal(f.events.length,0);
 assert.match(await (await f.second('1')).text(),/Recording has started/);
 assert.equal(f.db.rows.client_voice_calls[0].recording_started,true);
 await f.second('1');assert.equal(f.events.length,2);
 assert.equal(f.events[1].body.get('RecordingStatusCallback'),'https://example.test/functions/v1/client-voice-webhook/recording?call=call');
 assert.equal(f.events[1].body.get('RecordingChannels'),'dual');
});
test('caller silence or refusal preserves business ID and the original unrecorded screening',async()=>{
 for(const d of ['','2','9']){
  const f=forwardRecording();await f.fn(signed('/incoming'));
  const dial=await (await f.result(d)).text();
  assert.match(dial,/handler\.twilio\.com/);assert.match(dial,/callerId="\+18005550100"/);
  assert.doesNotMatch(dial,/record=|screen\?/);
  assert.doesNotMatch(await (await f.result('1')).text(),/<Dial/);
  await f.second('1');assert.equal(f.events.length,0);
 }
});
test('business refusal, voicemail, changed destination or disabled recording cannot start audio',async()=>{
 for(const d of ['','2','off','wrong']){
  const f=forwardRecording();await f.fn(signed('/incoming'));await f.result('1');
  if(d==='off')f.settings.mobile_recording_enabled=false;
  if(d==='wrong'){
   assert.equal((await f.fn(signed('/screen-result?call=call',{...params,CallSid:child,Digits:'1'}))).status,403);
  }else{
   const answer=await (await f.second(d==='off'?'1':d)).text();
   assert.match(answer,/without recording/);assert.doesNotMatch(answer,/<Hangup/);
  }
  assert.equal(f.events.length,0);
 }
});

test('spoken customer permission on a forward never replaces the business keypad',async()=>{
 for(const [answer,ok] of [[{SpeechResult:'Yes.',Confidence:'0.99'},true],[{SpeechResult:'no',Confidence:'1'},false],[{SpeechResult:'Yes',Confidence:'0.45'},false],[{Digits:'1'},false],[{},false]]){
  const f=forwardRecording();f.settings.spoken_permission_enabled=true;
  const opening=await (await f.fn(signed('/incoming'))).text();
  assert.match(opening,/record and transcribe/);assert.match(opening,/input="speech"/);assert.doesNotMatch(opening,/Press 1/);
  assert.ok(opening.indexOf('</Say>')<opening.indexOf('<Gather'));
  const dial=await (await f.fn(signed('/permission?call=call&permission=spoken-v1',{...params,...answer}))).text();
  assert.match(dial,/<Dial/);assert.equal(dial.includes('/screen?call='),ok);
  assert.equal(f.events.length,0);
  if(ok){
    const screen=await (await f.fn(signed('/screen?call=call',{...params,CallSid:child,To:f.settings.forward_number}))).text();
    assert.match(screen,/Press 1/);assert.doesNotMatch(screen,/input="speech"/);
    await f.second('1');assert.equal(f.events.filter(e=>e.method==='POST').length,1);
  }
  assert.equal(f.db.rows.client_voice_calls[0].customer_permission_result,ok?'accepted':'not_granted');
 }
});
