import test from 'node:test';
import assert from 'node:assert/strict';
import {refreshIncoming} from '../supabase/functions/client-phone/refresh-incoming.ts';
import {createClientPhone} from '../supabase/functions/client-phone/handler.ts';
const cid='11111111-1111-4111-8111-111111111111',iid='22222222-2222-4222-8222-222222222222';
const account='AC'+'a'.repeat(32),parent='CA'+'b'.repeat(32),child='CA'+'c'.repeat(32);
function fixture(){
 const call={id:'call',client_id:cid,inquiry_id:iid,provider_sid:parent,direction:'inbound',status:'ringing',duration:null};
 const rows={client_voice_calls:[call],communication_accounts:[{client_id:cid,provider:'twilio',status:'active',provider_account_sid:account}],client_voice_settings:[{client_id:cid,forward_number:'+12025550102'}]};
 const db={rows,rpc:async()=>({data:{api_key:'key',api_secret:'secret'}}),from(table){let filters=[],update,limit=Infinity;const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},in(k,v){filters.push(r=>v.includes(r[k]));return q;},order(){return q;},limit(n){limit=n;return q;},update(v){update=v;return q;},maybeSingle:async()=>({data:rows[table]?.find(r=>filters.every(f=>f(r)))}),then(resolve){const found=(rows[table]||[]).filter(r=>filters.every(f=>f(r))).slice(0,limit);const result=found.map(r=>({...r}));if(update)found.forEach(r=>Object.assign(r,update));return Promise.resolve({data:result}).then(resolve);}};return q;}};
 const remote={sid:child,account_sid:account,parent_call_sid:parent,to:'+12025550102',direction:'outbound-dial',status:'no-answer',duration:'0'};
 const request=async(url,options)=>{assert.equal(url,`https://api.twilio.com/2010-04-01/Accounts/${account}/Calls.json?ParentCallSid=${parent}&PageSize=2`);assert.equal(options.method,'GET');return Response.json({calls:[remote],next_page_uri:null});};
 return {db,call,remote,request};
}
test('refresh obtains the forwarded leg outcome, preserving missed calls and original lead scope',async()=>{
 for(const state of ['no-answer','canceled','busy','failed','completed','in-progress']){
  const {db,call,remote,request}=fixture();remote.status=state;remote.duration='12';
  db.rows.client_voice_calls.push({...call,id:'other',inquiry_id:'other-lead'});
  assert.deepEqual(await refreshIncoming(db,cid,iid,request),{checked:1,unavailable:0});
  assert.equal(call.status,state);assert.equal(call.duration,state==='in-progress'?null:12);assert.equal(db.rows.client_voice_calls[1].status,'ringing');
 }
});
test('refresh rejects mismatched account, parent, destination and ambiguous child legs',async()=>{
 for(const change of [{account_sid:'AC'+'d'.repeat(32)},{parent_call_sid:'CA'+'d'.repeat(32)},{to:'+12025550999'},{direction:'inbound'}]){
  const {db,call,remote,request}=fixture();Object.assign(remote,change);assert.equal((await refreshIncoming(db,cid,iid,request)).unavailable,1);assert.equal(call.status,'ringing');
 }
 const {db,call,remote}=fixture();await refreshIncoming(db,cid,iid,async()=>Response.json({calls:[remote,remote]}));assert.equal(call.status,'ringing');
});
test('provider errors preserve history and return an explicit unavailable result',async()=>{
 const {db,call}=fixture();assert.deepEqual(await refreshIncoming(db,cid,iid,async()=>{throw Error('timeout');}),{checked:0,unavailable:1});assert.equal(call.status,'ringing');
});
test('refresh never downgrades a concurrent terminal callback or an already connected call',async()=>{
 const {db,call,remote,request}=fixture();remote.status='in-progress';await refreshIncoming(db,cid,iid,async(...args)=>{call.status='completed';call.duration=40;return request(...args);});assert.equal(call.status,'completed');assert.equal(call.duration,40);
 call.status='in-progress';remote.status='ringing';await refreshIncoming(db,cid,iid,request);assert.equal(call.status,'in-progress');
});
test('terminal history is not queried again and cross-lead refresh performs no provider request',async()=>{
 const {db,call}=fixture();const forbidden=()=>{throw Error('must not query provider');};
 assert.deepEqual(await refreshIncoming(db,cid,'other',forbidden),{checked:0,unavailable:0});
 call.status='completed';assert.deepEqual(await refreshIncoming(db,cid,iid,forbidden),{checked:0,unavailable:0});
});
test('refresh endpoint requires authenticated client membership before any provider access',async()=>{
 const {db}=fixture();db.auth={getUser:async()=>({data:{user:{id:'user'}}})};
 db.rows.clients=[{id:cid,status:'active'}];db.rows.crm_lite_settings=[{client_id:cid,enabled:true,portal_enabled:true}];
 const fn=createClientPhone(db,'https://example.test',()=>{},()=>{throw Error('must not call provider');});
 const res=await fn(new Request('https://example.test',{method:'POST',headers:{authorization:'Bearer valid'},body:JSON.stringify({client_id:cid,inquiry_id:iid,mode:'refresh_calls'})}));assert.equal(res.status,403);
});
