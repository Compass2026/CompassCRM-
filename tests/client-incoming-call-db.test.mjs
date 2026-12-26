import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {uuid_ossp} from '@electric-sql/pglite/contrib/uuid_ossp';
const client='00000000-0000-4000-b000-00000000000a',source='00000000-0000-4000-c000-000000000001',account='00000000-0000-4000-c000-000000000002';
const ac='AC'+'a'.repeat(32),cs='CA'+'b'.repeat(32);
test('full migration replay; new and existing callers, duplicate delivery, missed calls, portal isolation and RPC denial',async()=>{
 const db=new PGlite({extensions:{pgcrypto,uuid_ossp}});
 try{
  await db.exec('create role supabase_admin superuser login');
  await db.exec(readFileSync('supabase/tests/sandbox/bootstrap.sql','utf8').replace('create role postgres login nosuperuser bypassrls createrole createdb;','').replaceAll('database sandbox','database postgres'));
  await db.exec('set search_path=public,extensions');
  for(const f of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort()){
   try{await db.exec('begin;'+readFileSync('supabase/migrations/'+f,'utf8').replace(/^create extension if not exists pg_(cron|net);/gm,'')+';commit;');}catch(e){throw Error('Migration '+f+': '+e.message);}
  }
  await db.exec(readFileSync('supabase/tests/sandbox/fixtures.sql','utf8'));
  await db.exec(`insert into crm_lite_settings(client_id,enabled,portal_enabled) values('${client}',true,true) on conflict(client_id) do update set enabled=true,portal_enabled=true;
   insert into inquiry_sources(id,client_id,source_key,kind,label,enabled,secret_name) values('${source}','${client}','phone-test','phone_call','Incoming phone calls',true,'CRM_INTAKE_PHONE_TEST');
   insert into communication_accounts(id,client_id,provider_account_sid) values('${account}','${client}','${ac}');
   insert into communication_numbers(client_id,communication_account_id,provider_phone_number_sid,phone_number_e164,voice_enabled,is_primary) values('${client}','${account}','PN${'a'.repeat(32)}','+18005550100',true,true);
   insert into client_voice_settings(client_id,enabled,forward_number,forward_source_id) values('${client}',true,'+12025550102','${source}');`);
  const asRole=async(role,fn,user=null)=>{await db.exec(`set session authorization authenticator;set role ${role}`);try{if(user)await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);return await fn(db);}finally{await db.exec('set session authorization postgres;reset role');}};
  const record=async(s=cs,from='+12025550101',to='+18005550100')=>asRole('service_role',async tx=>(await tx.query('select client_voice_record_incoming($1,$2,$3,$4) c',[ac,s,from,to])).rows[0].c);
  const first=await record();assert.ok(first.inquiry_id);assert.equal(first.from_number,'+12025550101');
  assert.equal((await record()).id,first.id);
  assert.equal((await record('CA'+'c'.repeat(32))).inquiry_id,first.inquiry_id);
  await assert.rejects(record(cs,'+12025550103'),/identity mismatch/);
  await assert.rejects(record('CA'+'e'.repeat(32),'+12025550101','+18005550199'),/not configured/);
  const hidden=await record('CA'+'d'.repeat(32),'anonymous');assert.notEqual(hidden.inquiry_id,first.inquiry_id);
  await db.query("update client_voice_calls set status='no-answer' where id=$1",[first.id]);

  assert.equal((await db.query('select count(*)::int n from notification_jobs where client_id=$1',[client])).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from communication_consents where client_id=$1',[client])).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from inquiries where client_id=$1',[client])).rows[0].n,2);
  const own='00000000-0000-4000-a000-000000000011',other='00000000-0000-4000-a000-000000000012';
  const requestId='00000000-0000-4000-d000-000000000001';
  const reserve=(actor=own,sourceCall=first.id,request=requestId)=>asRole('service_role',async tx=>(await tx.query('select client_voice_reserve_callback($1,$2,$3,$4,$5) c',[client,actor,first.inquiry_id,sourceCall,request])).rows[0].c);
  await assert.rejects(reserve(),/mobile_callback_not_ready/);
  await db.query('update client_voice_settings set mobile_callback_enabled=true where client_id=$1',[client]);
  await assert.rejects(reserve(other),/forbidden/);
  await assert.rejects(reserve(own,'00000000-0000-4000-c000-000000000099'),/call_not_found/);
  const callback=await reserve();assert.equal(callback.created,true);assert.equal(callback.call.to_number,'+12025550101');assert.equal(callback.call.from_number,'+18005550100');assert.equal(callback.call.callback_mobile_number,'+12025550102');assert.equal(callback.call.recording_requested,false);
  assert.equal((await reserve()).created,false);
  await assert.rejects(reserve(own,first.id,'00000000-0000-4000-d000-000000000002'),/callback_in_progress/);
  await assert.rejects(reserve(own,hidden.id),/invalid_request/);
  await db.query("update client_voice_calls set callback_phase='finished',status='completed' where id=$1",[callback.call.id]);
  const retry=await reserve(own,first.id,'00000000-0000-4000-d000-000000000002');assert.equal(retry.created,true);
  for(const role of ['authenticated','anon'])await assert.rejects(asRole(role,tx=>tx.query('select client_voice_reserve_callback($1,$2,$3,$4,$5)',[client,own,first.inquiry_id,first.id,requestId]),own),/permission denied/);
  const visible=await asRole('authenticated',tx=>tx.query('select id,phone_e164 from portal_inquiries where id=$1',[first.inquiry_id]),own);assert.equal(visible.rows[0].phone_e164,'+12025550101');
  for(const role of ['authenticated','anon']) await assert.rejects(asRole(role,tx=>tx.query('select client_voice_record_incoming($1,$2,$3,$4)',[ac,cs,'+12025550101','+18005550100']),own),/permission denied/);
  await assert.rejects(asRole('authenticated',tx=>tx.query('select * from client_voice_calls'),own),/permission denied/);
  assert.equal((await asRole('authenticated',tx=>tx.query('select id from portal_inquiries where id=$1',[first.inquiry_id]),other)).rows.length,0);
 }finally{await db.close();}
});
