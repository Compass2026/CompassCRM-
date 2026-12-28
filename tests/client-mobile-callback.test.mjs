import test from 'node:test';
import assert from 'node:assert/strict';
import webhooks from 'twilio/lib/webhooks/webhooks.js';
import {createMobileCallback} from '../supabase/functions/client-mobile-callback/handler.ts';
import {startMobileCallback,refreshMobileCallbacks} from '../supabase/functions/client-phone/mobile-callback.ts';
const id='11111111-1111-4111-8111-111111111111',ac='AC'+'a'.repeat(32),parent='CA'+'b'.repeat(32),child='CA'+'c'.repeat(32),base='https://example.test/functions/v1/client-mobile-callback';
function fixture(){
 const call={id,client_id:'client',inquiry_id:'lead',actor_id:'actor',direction:'outbound',callback_request_id:'request',callback_account_sid:ac,callback_mobile_number:'+12025550102',from_number:'+18005550100',to_number:'+12025550101',callback_phase:'starting',provider_sid:null,status:'calling-mobile',expires_at:new Date(Date.now()+120000).toISOString()};
 const tables={client_voice_calls:[call],client_voice_settings:[{client_id:'client',enabled:true,mobile_callback_enabled:true,forward_number:call.callback_mobile_number,max_call_seconds:3600}],clients:[{id:'client',status:'active'}],crm_lite_settings:[{client_id:'client',enabled:true,portal_enabled:true}],team_members:[],portal_users:[{client_id:'client',auth_user_id:'actor',is_active:true}]};
 let reserved=false;
 const db={tables,rpc:async name=>name==='communication_subaccount_secrets'?{data:{auth_token:'token',api_key:'key',api_secret:'secret'}}:{data:{created:!reserved,call:{...call}} ,...(reserved=true,{})},from(table){let filters=[],patch;const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},is(k,v){filters.push(r=>(r[k]??null)===v);return q;},in(k,v){filters.push(r=>v.includes(r[k]));return q;},limit(){return q;},update(p){patch=p;return q;},maybeSingle:async()=>{const r=tables[table]?.find(r=>filters.every(f=>f(r)));if(patch&&r)Object.assign(r,patch);return {data:r?{...r}:null};},then(resolve){const rows=(tables[table]||[]).filter(r=>filters.every(f=>f(r)));if(patch)rows.forEach(r=>Object.assign(r,patch));return Promise.resolve({data:rows.map(r=>({...r}))}).then(resolve);}};return q;}};
 return {db,call,fn:createMobileCallback(db,base,webhooks.validateRequest)};
}
function signed(route,p={}){const url=base+route+'?call='+id,params={AccountSid:ac,CallSid:parent,From:'+18005550100',To:'+12025550102',...p};return new Request(url,{method:'POST',body:new URLSearchParams(params),headers:{'x-twilio-signature':webhooks.getExpectedTwilioSignature('token',url,params)}});}
const accept=async f=>{await f.fn(signed('/answer'));return f.fn(signed('/accept',{Digits:'1',CustomerNumber:'+19005559999'}));};
test('mobile rings first and only a signed press 1 dials the stored customer using the business number',async()=>{
 const f=fixture();const prompt=await f.fn(signed('/answer'));const body=await prompt.text();assert.match(body,/<Gather/);assert.doesNotMatch(body,/<Dial/);
 const r=await f.fn(signed('/accept',{Digits:'1',CustomerNumber:'+19005559999'}));const dial=await r.text();assert.match(dial,/callerId="\+18005550100"/);assert.match(dial,/>\+12025550101<\/Number>/);assert.doesNotMatch(dial,/19005559999|record=/);assert.equal(f.call.callback_phase,'dialing');
 assert.doesNotMatch(await (await f.fn(signed('/accept',{Digits:'1'}))).text(),/<Dial/);
});
test('voicemail, timeout and decline cannot call the customer',async()=>{
 for(const digits of ['', '2']){const f=fixture();await f.fn(signed('/answer'));assert.doesNotMatch(await(await f.fn(signed('/accept',{Digits:digits}))).text(),/<Dial/);assert.equal(f.call.status,'callback-canceled');}
 const f=fixture();await f.fn(signed('/answer'));await f.fn(signed('/mobile-status',{CallStatus:'completed'}));assert.equal(f.call.status,'callback-canceled');
});
test('signatures, mobile identity and child ownership are required',async()=>{
 const f=fixture();assert.equal((await f.fn(new Request(base+'/answer?call='+id,{method:'POST',body:new URLSearchParams({AccountSid:ac,CallSid:parent})}))).status,403);
 assert.equal((await f.fn(signed('/answer',{To:'+12025550999'}))).status,403);
 await accept(f);
 assert.equal((await f.fn(signed('/customer-status',{CallSid:child,ParentCallSid:'CA'+'d'.repeat(32),To:f.call.to_number,CallStatus:'completed'}))).status,403);
 assert.equal(f.call.callback_phase,'dialing');
});
test('customer outcome wins over parent completion and late progress callbacks',async()=>{
 const f=fixture();await accept(f);
 await f.fn(signed('/mobile-status',{CallStatus:'completed'}));assert.equal(f.call.callback_phase,'dialing');
 const p={CallSid:child,ParentCallSid:parent,To:f.call.to_number,CallStatus:'no-answer',CallDuration:'0'};
 await f.fn(signed('/customer-status',p));assert.equal(f.call.status,'no-answer');assert.equal(f.call.callback_phase,'finished');
 await f.fn(signed('/customer-status',{...p,CallStatus:'ringing'}));assert.equal(f.call.status,'no-answer');
});
test('revoked membership and expired callbacks do not dial',async()=>{
 for(const revoke of [f=>{f.db.tables.portal_users=[];},f=>{f.call.expires_at='2000-01-01';}]){const f=fixture();await f.fn(signed('/answer'));revoke(f);assert.doesNotMatch(await(await f.fn(signed('/accept',{Digits:'1'}))).text(),/<Dial/);assert.equal(f.call.status,'callback-canceled');}
});
test('one reserved request sends one mobile call and duplicates never send again',async()=>{
 const f=fixture();let sent=0;
 const request=async(url,options)=>{sent++;assert.equal(options.method,'POST');const p=new URLSearchParams(options.body);assert.equal(p.get('To'),f.call.callback_mobile_number);assert.equal(p.get('From'),f.call.from_number);assert.match(p.get('Url'),/client-mobile-callback\/answer/);return Response.json({sid:parent});};
 await startMobileCallback(f.db,'https://example.test','client','actor','lead','source','request',request);
 await startMobileCallback(f.db,'https://example.test','client','actor','lead','source','request',request);assert.equal(sent,1);
});
test('unknown provider result never retries a paid call; signed answer can recover it',async()=>{
 const f=fixture();let sent=0;const request=async()=>{sent++;throw Error('timeout');};
 assert.equal((await startMobileCallback(f.db,'https://example.test','client','actor','lead','source','request',request)).status,'callback-uncertain');
 await startMobileCallback(f.db,'https://example.test','client','actor','lead','source','request',request);assert.equal(sent,1);
 await f.fn(signed('/answer'));assert.equal(f.call.callback_phase,'waiting');
});
test('refresh obtains child result without inferring customer answer from parent completion',async()=>{
 const f=fixture();await accept(f);
 const request=async url=>Response.json(url.includes('ParentCallSid')?{calls:[{sid:child,direction:'outbound-dial',account_sid:ac,parent_call_sid:parent,to:f.call.to_number,from:f.call.from_number,status:'no-answer',duration:'0'}]}:{sid:parent,account_sid:ac,to:f.call.callback_mobile_number,from:f.call.from_number,status:'completed'});
 assert.equal((await refreshMobileCallbacks(f.db,'client','lead',request)).checked,1);assert.equal(f.call.status,'no-answer');
});

test('refresh leaves an ambiguous callback open and does not invent missing duration', async () => {
  const f = fixture();
  await accept(f);
  const remote = {sid: parent, account_sid: ac, to: f.call.callback_mobile_number,
    from: f.call.from_number, status: 'completed'};
  const leg = {sid: child, account_sid: ac, direction: 'outbound-dial', parent_call_sid: parent,
    to: f.call.to_number, from: f.call.from_number, status: 'completed', duration: null};
  const refresh = patch => refreshMobileCallbacks(f.db, 'client', 'lead', async url =>
    Response.json(url.includes('ParentCallSid') ? {calls: [{...leg, ...patch}]} : remote));
  for (const patch of [{direction: 'outbound-api'}, {sid: null}, {parent_call_sid: child}]) {
    assert.equal((await refresh(patch)).unavailable, 1);
    assert.equal(f.call.callback_phase, 'dialing');
  }
  assert.equal((await refresh({})).checked, 1);
  assert.equal(f.call.status, 'completed');
  assert.equal(f.call.duration, null);
});

function callbackRecording(mode='ok'){
 const f=fixture(), requests=[];
 Object.assign(f.db.tables.client_voice_settings[0],{recording_enabled:true,mobile_recording_enabled:true});
 f.fn=createMobileCallback(f.db,base,webhooks.validateRequest,async(url,o)=>{
   requests.push({url,method:o.method});
   if(o.method==='GET')return Response.json({sid:child,account_sid:ac,parent_call_sid:mode==='mismatch'?child:parent,to:f.call.to_number,direction:'outbound-dial'});
   if(mode==='unknown')throw Error('timeout');
   return Response.json({sid:'RE'+'2'.repeat(32)});
 });
 const customer=(Digits,path='/screen-result')=>f.fn(signed(path,{CallSid:child,To:f.call.to_number,Digits}));
 return {...f,requests,customer};
}
test('callback connects unrecorded on operator 3, still cancels on 2 or missing confirmation',async()=>{
 for(const Digits of ['3','2','']){
  const f=callbackRecording();
  assert.match(await (await f.fn(signed('/answer'))).text(),/Press 3 to call without recording/);
  const dial=await (await f.fn(signed('/accept',{Digits}))).text();
  assert.equal(dial.includes('<Dial'),Digits==='3');
  assert.doesNotMatch(dial,/screen\?|record=/);
  await f.customer('1');assert.equal(f.requests.length,0);
 }
});
test('operator acceptance never starts audio by itself, customer silence or 2 leaves the call unrecorded',async()=>{
 for(const d of ['2','']){
  const f=callbackRecording();assert.match(await (await accept(f)).text(),/screen\?call=/);
  assert.match(await (await f.customer('','/screen')).text(),/recording and transcription/);
  assert.equal(f.requests.length,0);
  assert.match(await (await f.customer(d)).text(),/without recording/);
  assert.equal(f.call.recording_consent,'declined');
  await f.customer('1');assert.equal(f.requests.length,0);
 }
});
test('only the correct customer may consent, recording is never retried on uncertain results',async()=>{
 for(const mode of ['mismatch','ok','unknown']){
  const f=callbackRecording(mode);await accept(f);
  assert.equal((await f.fn(signed('/screen-result',{Digits:'1'}))).status,403);
  const res=await f.customer('1');
  if(mode==='mismatch'){assert.equal(res.status,403);assert.equal(f.requests.length,1);continue;}
  assert.match(await res.text(),mode==='ok'?/has started/:/uncertain/);
  await f.customer('1');
  assert.equal(f.requests.filter(r=>r.method==='POST').length,1);
  assert.equal(!!f.call.recording_started,mode==='ok');
  assert.equal(f.call.consent_child_sid,child);
 }
});

test('customer speaks after operator opts in on callback, with no recording on mixed or missing input',async()=>{
  for(const [SpeechResult,Confidence,ok] of [['Yes','0.95',true],['Yes, no','0.99',false],['Yes','',false],['','',false]]){
    const f=callbackRecording();f.db.tables.client_voice_settings[0].spoken_permission_enabled=true;
    await accept(f);
    const speech=await (await f.customer('','/screen')).text();
    assert.match(speech,/speechTimeout="2"/);assert.match(speech,/permission=spoken-v1/);
    const params={AccountSid:ac,CallSid:child,From:f.call.from_number,To:f.call.to_number,SpeechResult,Confidence};
    const url=base+'/screen-result?call='+id+'&permission=spoken-v1';
    const res=await f.fn(new Request(url,{method:'POST',headers:{'x-twilio-signature':webhooks.getExpectedTwilioSignature('token',url,params)},body:new URLSearchParams(params)}));
    assert.equal(res.status,200);assert.equal(f.requests.filter(r=>r.method==='POST').length,ok?1:0);
    assert.equal(f.call.customer_permission_result,ok?'accepted':'not_granted');
    assert.equal(f.call.customer_permission_prompt,'spoken-v1');
    assert.ok(!('SpeechResult' in f.call));
  }
});
