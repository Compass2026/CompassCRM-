-- Full migration replay: synthetic data only; executed as sandbox superuser,
-- actual authenticator/session roles exercised, all changes discarded with cluster.
\set ON_ERROR_STOP on
insert into public.clients(id,name,city,state,status) values
 ('00000000-0000-4000-b001-0000000000ca','Synthetic baseline A','Wichita','KS','active'),
 ('00000000-0000-4000-b001-0000000000cb','Synthetic baseline B','Salina','KS','active');
insert into public.crm_lite_settings(client_id,enabled,portal_enabled,workspace_enabled)
 values ('00000000-0000-4000-b001-0000000000ca',true,true,true),
 ('00000000-0000-4000-b001-0000000000cb',true,true,true);
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-a001-0000000000ca','baseline-a@example.test',now()),
 ('00000000-0000-4000-a001-0000000000cb','baseline-b@example.test',now());
insert into public.portal_users(id,client_id,auth_user_id,email,name,is_active,access_scope) values
 ('00000000-0000-4000-c001-0000000000ca','00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-a001-0000000000ca','baseline-a@example.test','Synthetic A',true,'leads_only'),
 ('00000000-0000-4000-c001-0000000000cb','00000000-0000-4000-b001-0000000000cb','00000000-0000-4000-a001-0000000000cb','baseline-b@example.test','Synthetic B',true,'leads_only');
insert into public.connect_pilot_access(portal_user_id,client_id) values
 ('00000000-0000-4000-c001-0000000000ca','00000000-0000-4000-b001-0000000000ca'),
 ('00000000-0000-4000-c001-0000000000cb','00000000-0000-4000-b001-0000000000cb');

-- Save fixture IDs for the assertions without granting access to tables.
create schema baseline_replay;
create table baseline_replay.saved(k text primary key,v jsonb);
grant usage on schema baseline_replay to authenticated,service_role;
grant select,insert on baseline_replay.saved to authenticated;
grant select on baseline_replay.saved to service_role;
-- The admin uses the real team role; existing database guards remain active.
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
select public.connect_baseline_prepare('00000000-0000-4000-b001-0000000000ca','America/Chicago');
\if :{?connect_release_candidate}
select public.connect_baseline_prepare('00000000-0000-4000-b001-0000000000cb','America/Los_Angeles');
\else
select public.connect_baseline_prepare('00000000-0000-4000-b001-0000000000cb','America/Chicago');
\endif
\if :{?connect_release_candidate}
-- Preparing an actual account does not enable operations. No authenticated
-- role can turn the activation switches on directly.
do $gate$
declare c uuid:='00000000-0000-4000-b001-0000000000ca';r jsonb;
begin
  r:=public.connect_baseline_read(c);
  if r->>'operations_enabled' is distinct from 'false' or r->>'contact_import_enabled' is distinct from 'false'
     or r->>'outbound_enabled' is distinct from 'false' then raise exception 'prepared baseline active by default';end if;
  begin perform public.connect_baseline_manual_lead(c,gen_random_uuid(),'Gate check','gate@example.test',null,null,'blocked');
    raise exception 'unactivated manual intake accepted';exception when insufficient_privilege then null;end;
  begin update connect_baseline_private.baseline_settings set operations_enabled=true where client_id=c;
    raise exception 'authenticated activation accepted';exception when insufficient_privilege then null;end;
end $gate$;
reset role;
reset session authorization;
-- Isolated test only: simulate separately approved, privileged synthetic
-- internal operations activation after installation of all four stages.
update connect_baseline_private.baseline_settings set operations_enabled=true
  where client_id in('00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-b001-0000000000cb');
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
\endif
insert into baseline_replay.saved values ('a',public.connect_baseline_manual_lead(
 '00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-d001-000000000001','Synthetic caller','baseline-lead@example.test','+12025550125','Repair','Synthetic lead'));
insert into baseline_replay.saved values ('b',public.connect_baseline_manual_lead(
 '00000000-0000-4000-b001-0000000000cb','00000000-0000-4000-d001-000000000001','Synthetic caller','baseline-lead@example.test','+12025550125','Repair','Synthetic lead'));
do $$declare receipt jsonb;
begin
  receipt := public.connect_baseline_manual_lead('00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-d001-000000000001','Synthetic caller','baseline-lead@example.test','+12025550125','Repair','Synthetic lead');
  if receipt->>'duplicate' is distinct from 'true' or receipt->>'inquiry_id' is distinct from (select v->>'inquiry_id' from baseline_replay.saved where k='a') then raise exception 'manual replay not idempotent'; end if;
end $$;
reset role;
reset session authorization;
-- Scope the source identifiers to the test helper; not the real app.
insert into baseline_replay.saved select 'manual_source',jsonb_build_object('id',id,'source_key',source_key)
 from public.inquiry_sources where kind='manual' and client_id='00000000-0000-4000-b001-0000000000ca';
insert into baseline_replay.saved select 'admin_actor',jsonb_build_object('id',id) from public.team_members
 where auth_user_id='00000000-0000-4000-a000-000000000001';
do $$ begin
 if has_function_privilege('service_role','public.connect_baseline_manual_lead(uuid,uuid,text,text,text,text,text)','execute')
 or has_function_privilege('anon','public.connect_baseline_prepare(uuid,text)','execute')
 or has_function_privilege('service_role','public.connect_baseline_read(uuid)','execute')
 then raise exception 'baseline RPC privilege leaked'; end if;
end $$;
-- Existing service-role source lookup and receipt/duplicate routes must all reject manual.
set session authorization authenticator;
set role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',false);
do $$declare source_id uuid; source_key text; actor_id uuid;
begin
 select (v->>'id')::uuid,v->>'source_key' into source_id,source_key from baseline_replay.saved where k='manual_source';
 select (v->>'id')::uuid into actor_id from baseline_replay.saved where k='admin_actor';
 if public.crm_inquiry_source(source_key) is not null then raise exception 'manual source still visible to provider'; end if;
 begin perform public.crm_record_token_issued(source_id,actor_id); raise exception 'manual token accepted';
 exception when no_data_found then null; end;
 begin perform public.crm_ingest_inquiry(jsonb_build_object('source_id',source_id,'submission_id','00000000-0000-4000-d001-000000000001',
    'payload_sha256',repeat('a',64),'email_status','accepted'));raise exception 'manual duplicate accepted by provider';
 exception when no_data_found then null; end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a001-0000000000ca"}',false);
do $$declare lead_a uuid;lead_b uuid;rev integer;
begin
 select (v->>'inquiry_id')::uuid into lead_a from baseline_replay.saved where k='a';
 select (v->>'inquiry_id')::uuid into lead_b from baseline_replay.saved where k='b';
 if public.connect_baseline_read('00000000-0000-4000-b001-0000000000ca') is null
    or public.connect_baseline_read('00000000-0000-4000-b001-0000000000cb') is not null then raise exception 'portal scope incorrect'; end if;
 begin perform public.connect_baseline_manual_lead('00000000-0000-4000-b001-0000000000ca',gen_random_uuid(),'Portal attempt','portal@example.test',null,'Repair','Denied');
    raise exception 'portal manual intake unexpectedly accepted'; exception when insufficient_privilege then null; end;
 rev := public.crm_connect_followup(lead_a,0,'scheduled',(now() at time zone 'America/Chicago')::date+1,'Call synthetic lead');
 if rev<>1 then raise exception 'followup not persisted'; end if;
 begin perform public.crm_connect_followup(lead_b,0,'scheduled',current_date+1,'Wrong tenant');
    raise exception 'cross-tenant followup accepted'; exception when insufficient_privilege then null; end;
 rev := public.crm_connect_sale(lead_a,0,'new',null,'won',null,2850000,null,(now() at time zone 'America/Chicago')::date,true);
 if rev<>1 then raise exception 'sale not persisted'; end if;
end $$;
reset role;
reset session authorization;
do $$declare lead_a uuid;lead_b uuid;
begin
 select (v->>'inquiry_id')::uuid into lead_a from baseline_replay.saved where k='a';
 select (v->>'inquiry_id')::uuid into lead_b from baseline_replay.saved where k='b';
 if lead_a=lead_b or (select count(*) from public.inquiries where id in(lead_a,lead_b))<>2 then raise exception 'manual tenant record mismatch'; end if;
 if (select count(distinct contact_id) from public.inquiries where id in(lead_a,lead_b))<>2 then raise exception 'contact crossing tenant'; end if;
 if (select count(*) from public.inquiry_events where inquiry_id in(lead_a,lead_b) and kind='received' and actor_kind='team')<>2 then raise exception 'creation audit mismatch'; end if;
 if exists(select 1 from public.notification_jobs where inquiry_id in(lead_a,lead_b)) then raise exception 'unexpected notification'; end if;
 if not exists(select 1 from public.connect_sales where inquiry_id=lead_a and stage='won' and agreed_cents=2850000) or
    not exists(select 1 from public.connect_followups where inquiry_id=lead_a and action='scheduled') then raise exception 'canonical workflow missing'; end if;
 if exists(select 1 from public.inquiries where id in(lead_a,lead_b) and email_status<>'not_reported') then raise exception 'fabricated email outcome'; end if;
end $$;
select 'Compass Connect real-schema manual → follow-up → won rehearsal passed' as result;

\if :{?connect_release_candidate}
-- Real legacy portal sale date validation must use the prepared account
-- timezone. 06:30 UTC is a new Central day and an earlier Pacific day
-- regardless of daylight saving, relative to the synthetic replay clock.
update public.inquiries set received_at=(date_trunc('day',now() at time zone 'UTC')-interval '2 days'+interval '6 hours 30 minutes') at time zone 'UTC',
  submitted_at=(date_trunc('day',now() at time zone 'UTC')-interval '2 days'+interval '6 hours 30 minutes') at time zone 'UTC'
  where id=(select (v->>'inquiry_id')::uuid from baseline_replay.saved where k='b');
insert into baseline_replay.saved select 'pacific_day',jsonb_build_object('day',(received_at at time zone 'America/Los_Angeles')::date,
  'central',(received_at at time zone 'America/Chicago')::date) from public.inquiries
  where id=(select (v->>'inquiry_id')::uuid from baseline_replay.saved where k='b');
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a001-0000000000cb"}',false);
do $date$
declare lid uuid;d date;central date;rev integer;
begin
  select (v->>'inquiry_id')::uuid into lid from baseline_replay.saved where k='b';
  select (v->>'day')::date,(v->>'central')::date into d,central from baseline_replay.saved where k='pacific_day';
  if central<>d+1 then raise exception 'Pacific test boundary wrong';end if;
  rev:=public.crm_connect_sale(lid,0,'new',null,'won',null,220000,null,d,false);
  if rev<>1 then raise exception 'Pacific date sale not recorded';end if;
end $date$;
reset role;
reset session authorization;
do $date$ begin
  if not exists(select 1 from public.connect_sales s where s.inquiry_id=(select (v->>'inquiry_id')::uuid from baseline_replay.saved where k='b')
    and s.outcome_on=(select (v->>'day')::date from baseline_replay.saved where k='pacific_day') and s.agreed_cents=220000) then
    raise exception 'canonical Pacific date not preserved';end if;
end $date$;
select 'Static candidate real legacy portal Pacific day-boundary sale verified' as result;
\endif
