import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";

// Rehearsal uses the relevant deployed column/constraint contracts and
// synthetic identities. This is not a full Supabase migration replay.
test("admin manual intake uses canonical tenant records; retries, conflicts and private sources are safe",async()=>{
 const db=new PGlite(), a=crypto.randomUUID(),b=crypto.randomUUID(),c=crypto.randomUUID(),
   admin=crypto.randomUUID(),staff=crypto.randomUUID(),portal=crypto.randomUUID(),
   adminId=crypto.randomUUID(),staffId=crypto.randomUUID(),portalId=crypto.randomUUID(),request=crypto.randomUUID();
 try{
  await db.exec(String.raw`
    create role anon;create role authenticated;create role service_role;create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('sandbox.actor',true),'')::uuid$$;
    grant usage on schema auth to anon,authenticated;
    create table public.clients(id uuid primary key);
    create table public.team_members(id uuid primary key,auth_user_id uuid unique,role text,name text);
    create table public.portal_users(id uuid primary key,client_id uuid references clients(id),auth_user_id uuid,is_active boolean,access_scope text);
    create table public.crm_lite_settings(client_id uuid primary key,enabled boolean,portal_enabled boolean,workspace_enabled boolean);
    create table public.connect_pilot_access(portal_user_id uuid primary key references portal_users(id),client_id uuid references clients(id));
    create function public.portal_client_id() returns uuid language sql stable security definer set search_path=pg_catalog,pg_temp
      as $$select u.client_id from public.portal_users u where u.auth_user_id=auth.uid() and u.is_active limit 1$$;
    create table public.inquiry_sources(
      id uuid primary key default gen_random_uuid(),client_id uuid not null references clients(id),
      source_key text not null unique check(source_key~'^[a-z0-9][a-z0-9-]{2,62}$'),
      kind text not null default 'website_form' constraint inquiry_sources_kind_check check(kind in('website_form','phone_call')),
      label text not null,site_url text check(site_url~'^https://'),enabled boolean not null default false,
      secret_name text not null unique check(secret_name~'^CRM_INTAKE_[A-Z0-9_]{3,80}$'),
      token_issued_at timestamptz,token_issued_by uuid references team_members(id),created_by uuid references team_members(id),
      unique(id,client_id)
    );
    create table public.contacts(
      id uuid primary key default gen_random_uuid(),client_id uuid not null references clients(id),
      first_name text,phone_e164 text check(phone_e164~'^\+[1-9][0-9]{7,14}$'),
      email text check(email~'^[^@\s]+@[^@\s]+\.[^@\s]+$'),source text not null default 'manual'
        check(source in('manual','inbound_sms','import','web_form')),created_by uuid references team_members(id),
      check(phone_e164 is not null or email is not null),unique(id,client_id)
    );
    create unique index contacts_client_phone on contacts(client_id,phone_e164) where phone_e164 is not null;
    create table public.inquiries(
      id uuid primary key default gen_random_uuid(),client_id uuid not null references clients(id),
      source_id uuid not null,submission_id text not null check(submission_id~'^[A-Za-z0-9._:-]{8,100}$'),
      contact_id uuid,name text not null check(length(btrim(name)) between 1 and 200),email text,phone text,phone_e164 text,
      service_type text check(length(service_type)<=200),message text not null check(length(message)<=10000),
      submitted_at timestamptz not null,payload_sha256 text not null check(payload_sha256~'^[0-9a-f]{64}$'),
      status text not null default 'new',email_status text not null default 'not_reported',
      unique(id,client_id),unique(source_id,submission_id),
      foreign key(source_id,client_id) references inquiry_sources(id,client_id),
      foreign key(contact_id,client_id) references contacts(id,client_id)
    );
    create table public.inquiry_events(
      id uuid primary key default gen_random_uuid(),client_id uuid not null references clients(id),inquiry_id uuid not null,
      kind text not null check(kind in('received','status_changed','contact_matched','note_added','email_reported','sms_consent','contact_relinked')),
      to_status text,detail jsonb not null default '{}',actor_kind text not null,
      actor_team_member_id uuid references team_members(id),actor_name text,
      foreign key(inquiry_id,client_id) references inquiries(id,client_id)
    );
    create table public.notification_jobs(id uuid primary key default gen_random_uuid());
    create table public.communication_consents(id uuid primary key default gen_random_uuid());
    create function public.fixture_crm_write_guard() returns trigger language plpgsql as $$
      begin
        if current_setting('compass.crm_write',true) is distinct from 'on' then
          raise exception 'crm_lite: function required' using errcode='42501'; end if;
        return new;
      end $$;
    create trigger inquiries_guard before insert on inquiries for each row execute function fixture_crm_write_guard();
    create trigger inquiry_events_guard before insert on inquiry_events for each row execute function fixture_crm_write_guard();
    insert into clients values ('${a}'),('${b}'),('${c}');
    insert into team_members values ('${adminId}','${admin}','admin','Synthetic Admin'),('${staffId}','${staff}','member','Synthetic Staff');
    insert into portal_users values ('${portalId}','${a}','${portal}',true,'leads_only');
    insert into crm_lite_settings values ('${a}',true,true,true),('${b}',true,true,true),('${c}',true,true,false);
    insert into connect_pilot_access values ('${portalId}','${a}');
    insert into inquiry_sources(client_id,source_key,kind,label,enabled,secret_name)
      values ('${a}','existing-web-form','website_form','Existing web',true,'CRM_INTAKE_EXISTING_WEB');
  `);
  await db.exec(await readFile(new URL("./fixtures/connect-baseline-provisioning.sql",import.meta.url),"utf8"));
  await db.exec(await readFile(new URL("./fixtures/connect-baseline-manual-intake.sql",import.meta.url),"utf8"));
  const as=actor=>db.exec(`reset role;set sandbox.actor='${actor}';set role authenticated`);
  const prepare=client=>db.query("select public.connect_baseline_prepare($1,'UTC')",[client]);
  const create=async(client,id=request,name="Synthetic Lead",email="lead@example.test",phone="+12025550123")=>
    (await db.query("select public.connect_baseline_manual_lead($1,$2,$3,$4,$5,'Repair','Synthetic inquiry') v",[client,id,name,email,phone])).rows[0].v;
  await as(admin);await prepare(a);await prepare(b);await prepare(c);
  await assert.rejects(create(c),/manual_intake_unavailable/);
  await assert.rejects(create(a,crypto.randomUUID()," ","lead@example.test"),/invalid_manual_lead/);
  await assert.rejects(create(a,crypto.randomUUID(),"Synthetic","lead@example.test","invalid"),/invalid_manual_lead/);
  const first=await create(a);
  assert.equal(first.duplicate,false);
  const retry=await create(a,request," Synthetic Lead ","LEAD@example.test");
  assert.deepEqual(retry,{...first,duplicate:true});
  await assert.rejects(create(a,request,"Different Name"),/manual_request_conflict/);
  const otherRequest=await create(a,crypto.randomUUID());
  assert.equal(otherRequest.contact_id,first.contact_id);
  assert.notEqual(otherRequest.inquiry_id,first.inquiry_id);
  const otherTenant=await create(b);
  assert.notEqual(otherTenant.contact_id,first.contact_id);
  assert.notEqual(otherTenant.inquiry_id,first.inquiry_id);
  const independent=await create(a,crypto.randomUUID(),"Another lead","other@example.test","+12025550124");
  assert.notEqual(independent.contact_id,first.contact_id);
  await assert.rejects(create(a,crypto.randomUUID(),"Conflict","lead@example.test","+12025550124"),/manual_contact_ambiguous/);
  await assert.rejects(db.query("select * from public.inquiries"),/permission denied/);
  await as(staff);await assert.rejects(create(a),/manual_intake_unavailable/);
  await as(portal);await assert.rejects(create(a),/manual_intake_unavailable/);
  await assert.rejects(create(b),/manual_intake_unavailable/);
  await db.exec("reset role;set role anon");
  await assert.rejects(create(a),/permission denied/);
  await db.exec("reset role");
  const sources=(await db.query("select client_id,kind,enabled,secret_name from public.inquiry_sources order by kind,client_id")).rows;
  assert.equal(sources.length,3);
  assert.equal(sources.filter(s=>s.kind==="manual").length,2);
  assert.ok(sources.filter(s=>s.kind==="manual").every(s=>s.enabled===false&&s.secret_name===null));
  assert.ok(sources.some(s=>s.kind==="website_form"&&s.enabled&&s.secret_name==="CRM_INTAKE_EXISTING_WEB"));
  await assert.rejects(db.exec("update inquiry_sources set enabled=true where kind='manual'"),/inquiry_sources_manual_isolation/);
  await assert.rejects(db.exec("update inquiry_sources set kind='website_form',secret_name='CRM_INTAKE_CONVERTED' where kind='manual'"),/manual_source_immutable/);
  assert.equal(Number((await db.query("select count(*) n from public.inquiries")).rows[0].n),4);
  assert.equal(Number((await db.query("select count(*) n from public.contacts where source='manual'")).rows[0].n),3);
  assert.equal(Number((await db.query("select count(*) n from public.inquiry_events where actor_kind='team' and actor_team_member_id=$1",[adminId])).rows[0].n),8);
  for(const table of ["notification_jobs","communication_consents"])assert.equal(Number((await db.query("select count(*) n from "+table)).rows[0].n),0);
  assert.equal(Number((await db.query("select count(*) n from public.connect_pilot_access")).rows[0].n),1);
 }finally{await db.close();}
});
