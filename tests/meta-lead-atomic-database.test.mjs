import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {metaIntakeStore} from "../supabase/functions/meta-lead-intake/store.ts";
import {PGlite} from "@electric-sql/pglite";
const a="00000000-0000-4000-8000-000000000001",b="00000000-0000-4000-8000-000000000002",s="00000000-0000-4000-8000-000000000003";
test("deferred Meta SQL transaction, role isolation, canonical receipt and no alert",async()=>{
 const db=new PGlite();try{
 // Minimal schema contract fixture, not a hosted or full migration replay.
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create function public.crm_caller() returns text language sql stable as $$select case when current_setting('role',true)='service_role' then 'service' else current_setting('role',true) end$$;
 create function public.crm_phone_e164(text) returns text language sql immutable as $$select case when $1 ~ '^\\+[0-9]+$' then $1 else null end$$;
 create table public.clients(id uuid primary key);
 create table public.crm_lite_settings(client_id uuid primary key references clients(id), enabled boolean not null, portal_enabled boolean not null);
 create table public.inquiry_sources(id uuid primary key,client_id uuid not null references clients(id),kind text not null check(kind in ('website_form','phone_call')),enabled boolean not null,unique(id,client_id));
 create table public.inquiries(id uuid primary key default gen_random_uuid(),client_id uuid not null,source_id uuid not null,submission_id text not null,name text not null,email text,phone text,phone_e164 text,message text not null,submitted_at timestamp with time zone not null,payload_sha256 text not null,email_status text not null,unique(id,client_id),unique(source_id,submission_id),foreign key(source_id,client_id) references inquiry_sources(id,client_id));
 create table public.inquiry_events(client_id uuid not null,inquiry_id uuid not null,kind text,to_status text,actor_kind text,actor_name text,detail jsonb,foreign key(inquiry_id,client_id) references inquiries(id,client_id));
 create table public.notification_jobs(id uuid primary key);
 insert into clients values ('${a}'),('${b}');
 insert into crm_lite_settings values ('${a}',true,false),('${b}',true,false);
 `);
 await db.exec(readFileSync("supabase/deferred/meta_lead_intake_rehearsal.sql","utf8"));
 await db.exec(`insert into inquiry_sources values ('${s}','${a}','meta_lead_form',true);insert into meta_intake_private.bindings values('account_A','form_A','${a}','${s}',false);`);
 const valid={clientId:a,accountId:"account_A",formId:"form_A",leadgenId:"lead_A",deliveryId:"evt_A",name:"Synthetic",email:"fixture@example.test",phone:null,submittedAt:"2026-07-30T00:00:00.000Z",publisherPlatform:null,campaignId:null,adId:null,adsetId:null,organic:false};
 const call=async p=>(await db.query("select public.meta_intake_record($1::jsonb) as result",[JSON.stringify(p)])).rows[0].result;
 await db.exec("set role anon");await assert.rejects(call(valid),{code:"42501"});
 await db.exec("reset role;set role authenticated");await assert.rejects(call(valid),{code:"42501"});
 await db.exec("reset role;set role service_role");await assert.rejects(db.exec("select * from meta_intake_private.bindings"),{code:"42501"});assert.equal(await call(valid),"disabled");
 await db.exec("reset role;update meta_intake_private.bindings set enabled=true;set role service_role");
 const store=metaIntakeStore(async (name,args)=>{try{const query=name==="meta_intake_binding"?await db.query("select public.meta_intake_binding($1,$2) as data",[args.p_account,args.p_form]):await db.query("select public.meta_intake_record($1::jsonb) as data",[JSON.stringify(args.p)]);return {data:query.rows[0].data,error:null};}catch(error){return {data:null,error};}});assert.equal((await store.binding("account_A","form_A")).clientId,a);assert.equal(await store.binding("account_B","form_A"),null);
 assert.equal(await call({...valid,clientId:b}),"disabled");assert.equal(await call({...valid,formId:"foreign"}),"disabled");
 assert.equal(await store.save(valid),"saved");assert.equal(await store.save(valid),"duplicate");assert.equal(await call({...valid,deliveryId:"evt_A_recovered"}),"duplicate");
 assert.equal(await call({...valid,deliveryId:"evt_new",email:"different@example.test"}),"conflict");
 assert.equal(await call({...valid,leadgenId:"lead_B"}),"conflict");
 await db.exec("reset role");
 let actual=(await db.query("select client_id,email,email_status,to_char(submitted_at at time zone 'UTC','YYYY-MM-DD') as date from inquiries")).rows;
 assert.deepEqual(actual,[{client_id:a,email:"fixture@example.test",email_status:"not_reported",date:"2026-07-30"}]);
 assert.equal((await db.query("select count(*)::int as n from notification_jobs")).rows[0].n,0);
 assert.equal((await db.query("select count(*)::int as n from meta_intake_private.deliveries")).rows[0].n,2);
 await db.exec(`update crm_lite_settings set portal_enabled=true where client_id='${a}';set role service_role`);
 assert.equal(await call({...valid,leadgenId:"lead_C",deliveryId:"evt_C"}),"disabled");
 }finally{await db.close();}
});
