import test from 'node:test';import assert from 'node:assert/strict';import {createWebsiteAckWorker,createWebsiteAckStore} from '../supabase/functions/bhg-website-ack-worker-candidate/handler.ts';
const tenant=crypto.randomUUID(),id=crypto.randomUUID(),secret='synthetic-worker-secret-32-character-value';
function setup(opts={}){const list=[],calls=[];const deps={configuredTenant:tenant,enabled:true,workerSecret:secret,list:async c=>{list.push(c);return [id]},store:{rpc:async(fn,p)=>{calls.push({fn,p});return {state:'held'}}},provider:{sendMessage:async()=>{throw Error('no provider sends in worker test')}},credentials:async()=>null,callbackBase:async()=>'',...opts};const handle=createWebsiteAckWorker(deps);const req=(auth=secret,method='POST',body='{}')=>handle(new Request('https://private.invalid',{method,headers:{'x-compass-ack-worker-secret':auth},...(method==='POST'?{body}:{})}));return {req,list,calls}}
test('worker denies missing or invalid secret and wrong method, no DB access',async()=>{const f=setup();assert.equal((await f.req('')).status,401);assert.equal((await f.req('bad')).status,401);assert.equal((await f.req(secret,'GET')).status,405);assert.deepEqual(f.list,[]);assert.deepEqual(f.calls,[])});
test('worker disabled default gate, ignores caller tenant/recipient inputs',async()=>{const f=setup({enabled:false});assert.equal((await (await f.req()).json()).state,'disabled');assert.equal(f.list.length,0);const active=setup();const r=await (await active.req(secret,'POST',JSON.stringify({client_id:crypto.randomUUID(),inquiry_id:crypto.randomUUID()}))).json();assert.equal(r.checked,1);assert.deepEqual(active.list,[tenant]);assert.equal(active.calls[0].p.p_client,tenant);assert.equal(active.calls[0].p.p_inquiry,id)});
test('worker rejects malformed, duplicate, and oversized candidate lists',async()=>{for(const rows of [[id,id],['bad'],Array.from({length:11},()=>crypto.randomUUID())]){const f=setup({list:async()=>rows});assert.equal((await f.req()).status,503);assert.equal(f.calls.length,0)}});

test('production raw RPC adapter preserves named reservation/fence arguments and JSON status envelope',async()=>{
 const msg=crypto.randomUUID(),account='AC'+'1'.repeat(32),service='MG'+'2'.repeat(32),sms='SM'+'3'.repeat(32);
 const calls=[],sends=[];
 const store=createWebsiteAckStore(async(fn,args)=>{calls.push({fn,args});switch(fn){
  case 'connect_bhg_website_ack_reserve':return {data:{state:'reserved',message_id:msg,account_sid:account,messaging_service_sid:service,from:'+18005550123',to:'+15555550123',body:'Synthetic care text'},error:null};
  case 'connect_bhg_website_ack_fence':return {data:{allowed:true},error:null};
  case 'communication_mark_sent':return {data:{state:'ok'},error:null};
  default:throw Error('Unexpected RPC');
 }});
 const f=setup({store,credentials:async()=>({scope:'subaccount',accountSid:account,keySid:'SK'+'4'.repeat(32),keySecret:'synthetic'}),callbackBase:async()=> 'https://example.org/status',provider:{sendMessage:async(c,p)=>{sends.push(p);return {sid:sms,status:'queued',errorCode:null,errorMessage:null}}}});
 const response=await (await f.req(secret,'POST')).json();assert.equal(response.states.submitted,1);assert.equal(sends.length,1);
 assert.deepEqual(calls[0],{fn:'connect_bhg_website_ack_reserve',args:{p_client:tenant,p_inquiry:id}});
 assert.deepEqual(calls[1],{fn:'connect_bhg_website_ack_fence',args:{p_client:tenant,p_inquiry:id,p_message:msg}});
 assert.equal(calls[2].fn,'communication_mark_sent');assert.equal(calls[2].args.p.message_id,msg);assert.equal(calls[2].args.p.provider_message_sid,sms);
 await assert.rejects(()=>store.rpc('communication_begin_outbound',{}),/ack_rpc_refused/);assert.equal(calls.length,3);
});
test('production adapter fails closed on error, null, or invalid response',async()=>{
 for(const v of [{data:null,error:null},{data:{state:'reserved'},error:{}},{data:[],error:null}]){
  const store=createWebsiteAckStore(async()=>v);await assert.rejects(()=>store.rpc('connect_bhg_website_ack_reserve',{p_client:tenant,p_inquiry:id}),/ack_rpc_unconfirmed/);
 }
});

test('scheduled wake consumes only a scoped one-shot token, rejects malformed/replay and ignores caller body',async()=>{
 const {createScheduledWebsiteAckHandler}=await import('../supabase/functions/bhg-website-ack-worker-candidate/handler.ts');const t='c'.repeat(64),consumed=[],calls=[];let used=false;
 const h=createScheduledWebsiteAckHandler({configuredTenant:null,enabled:false,workerSecret:null,list:async c=>{calls.push(c);return [id]},store:{rpc:async()=>({state:'held'})},provider:{sendMessage:async()=>{throw Error('must not send')}},credentials:async()=>null,callbackBase:async()=>''},tenant,async(c,v)=>{consumed.push([c,v]);if(used||v!==t)return false;used=true;return true});
 const request=(v)=>new Request('https://private.invalid/worker',{method:'POST',headers:{'x-compass-ack-schedule-token':v},body:JSON.stringify({clientId:crypto.randomUUID()})});
 assert.equal((await h(request('bad'))).status,401);assert.equal(consumed.length,0);assert.equal((await h(request(t))).status,200);assert.deepEqual(calls,[tenant]);assert.deepEqual(consumed,[[tenant,t]]);assert.equal((await h(request(t))).status,401);assert.equal(calls.length,1);
});
