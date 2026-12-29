\set ON_ERROR_STOP on
-- Actual complete migration replay with isolated synthetic clients.
insert into public.clients(id,name,city,state,status) values
 ('00000000-0000-4000-b009-000000000001','Contact import rehearsal A','Wichita','KS','active'),
 ('00000000-0000-4000-b009-000000000002','Contact import rehearsal B','Salina','KS','active'),
 ('00000000-0000-4000-b009-000000000003','Contact import disabled','Topeka','KS','active');
insert into public.crm_lite_settings(client_id,enabled,portal_enabled,workspace_enabled) values
 ('00000000-0000-4000-b009-000000000001',true,true,true),
 ('00000000-0000-4000-b009-000000000002',true,true,true),
 ('00000000-0000-4000-b009-000000000003',false,false,false);
insert into public.contacts(client_id,first_name,email,phone_e164,source) values
 ('00000000-0000-4000-b009-000000000001','Existing exact','known@example.test','+12025550160','manual'),
 ('00000000-0000-4000-b009-000000000001','Existing duplicate A','ambiguous@example.test','+12025550161','manual'),
 ('00000000-0000-4000-b009-000000000001','Existing duplicate B','AMBIGUOUS@example.test','+12025550162','manual'),
 ('00000000-0000-4000-b009-000000000001','Existing email only','email-only@example.test',null,'manual'),
 ('00000000-0000-4000-b009-000000000002','Other tenant only','foreign@example.test','+12025550170','manual');
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-a009-000000000001','import-portal@example.test',now()),
 ('00000000-0000-4000-a009-000000000002','import-owner@example.test',now());
insert into public.portal_users(client_id,auth_user_id,email,name,is_active,access_scope)
  values ('00000000-0000-4000-b009-000000000001','00000000-0000-4000-a009-000000000001','import-portal@example.test','Import portal',true,'leads_only');
insert into connect_baseline_private.staff_members(client_id,auth_user_id,display_name,role,active)
  values ('00000000-0000-4000-b009-000000000001','00000000-0000-4000-a009-000000000002','Import owner','owner',true);

-- Every preview and apply exercises the authenticating session role + claims.
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
select public.connect_baseline_prepare('00000000-0000-4000-b009-000000000001','America/Chicago');
select public.connect_baseline_prepare('00000000-0000-4000-b009-000000000002','America/Chicago');
select public.connect_baseline_prepare('00000000-0000-4000-b009-000000000003','America/Chicago');
\if :{?connect_release_candidate}
do $gate$ begin
  begin perform public.connect_product_contact_import_preview(
    '00000000-0000-4000-b009-000000000001',gen_random_uuid(),'[{"name":"Gate","email":"gate@example.test"}]'::jsonb);
    raise exception 'unactivated contact import accepted';exception when insufficient_privilege then null;end;
end $gate$;
reset role;
reset session authorization;
update connect_baseline_private.baseline_settings set operations_enabled=true
  where client_id in('00000000-0000-4000-b009-000000000001','00000000-0000-4000-b009-000000000002');
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
do $gate$ begin
  begin perform public.connect_product_contact_import_preview(
    '00000000-0000-4000-b009-000000000001',gen_random_uuid(),'[{"name":"Gate","email":"gate@example.test"}]'::jsonb);
    raise exception 'ops-only gate allowed contact import';exception when insufficient_privilege then null;end;
end $gate$;
reset role;
reset session authorization;
update connect_baseline_private.baseline_settings set contact_import_enabled=true
  where client_id in('00000000-0000-4000-b009-000000000001','00000000-0000-4000-b009-000000000002');
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
\endif
do $$
declare a constant uuid:='00000000-0000-4000-b009-000000000001';
  b constant uuid:='00000000-0000-4000-b009-000000000002';
  disabled constant uuid:='00000000-0000-4000-b009-000000000003';
  req constant uuid:='00000000-0000-4000-d009-000000000001';
  stale constant uuid:='00000000-0000-4000-d009-000000000002';
  other constant uuid:='00000000-0000-4000-d009-000000000003';
  rows jsonb:= '[
    {"name":"New contact","email":" NEW@example.test ","phone":"+12025550171"},
    {"name":"New contact","email":"new@example.test","phone":"+12025550171"},
    {"name":"Do not rename","email":"known@example.test","phone":"+12025550160"},
    {"name":"Ambiguous","email":"ambiguous@example.test","phone":null},
    {"name":"Do not enrich","email":"email-only@example.test","phone":"+12025550172"},
    {"name":"Conflicting A","email":"shared@example.test","phone":"+12025550173"},
    {"name":"Conflicting B","email":"shared@example.test","phone":"+12025550174"},
    {"name":"","email":null,"phone":null},
    {"name":"Cross tenant allowed","email":"foreign@example.test","phone":"+12025550170"},
    {"name":"Bad overlapping row","email":"bad-overlap@example.test","phone":"bad"},
    {"name":"Valid overlapping row","email":"bad-overlap@example.test","phone":"+12025550175"},
    {"name":"Injected foreign client","email":"injected@example.test","phone":"+12025550176","client_id":"00000000-0000-4000-b009-000000000002"}
  ]'::jsonb;
  late jsonb:='[{"name":"Late existing","email":"late@example.test","phone":"+12025550177"}]';
  p jsonb;r jsonb;again jsonb;
begin
  p:=public.connect_product_contact_import_preview(a,req,rows);
  if p->>'ready'<>'2' or p->>'duplicates'<>'2' or p->>'conflicts'<>'5' or p->>'invalid'<>'3' then
    raise exception 'unexpected import preview: %',p;end if;
  if p->'rows'->0->>'status'<>'ready' or p->'rows'->1->>'status'<>'duplicate' or
    p->'rows'->5->>'status'<>'review_conflict' or p->'rows'->6->>'status'<>'review_conflict' or
    p->'rows'->8->>'status'<>'ready' or p->'rows'->10->>'status'<>'review_conflict' then
    raise exception 'wrong preview classification: %',p;end if;
  if p->'rows'->0 ? 'email' or p->'rows'->0 ? 'match_ids' then raise exception 'private data leaked to preview';end if;
  if (select count(*) from public.contacts where client_id=a)<>4 then raise exception 'preview created a contact';end if;
  if public.connect_product_contact_import_preview(a,req,rows)<>p then raise exception 'preview retry drifted';end if;
  begin perform public.connect_product_contact_import_apply(a,req,rows,false);raise exception 'unconfirmed apply accepted';
    exception when invalid_parameter_value then null;end;
  begin perform public.connect_product_contact_import_apply(a,req,rows||'[{"name":"changed","email":"changed@example.test"}]'::jsonb,true);
    raise exception 'changed payload accepted';exception when serialization_failure then null;end;
  begin perform public.connect_product_contact_import_apply(b,req,rows,true);
    raise exception 'cross-client receipt accepted';exception when insufficient_privilege then null;end;
  begin perform public.connect_product_contact_import_preview(disabled,req,rows);
    raise exception 'disabled client preview accepted';exception when insufficient_privilege then null;end;
  if (select count(*) from public.contacts where client_id=a)<>4 then raise exception 'rejected apply changed contacts';end if;
  r:=public.connect_product_contact_import_apply(a,req,rows,true);
  if r->>'created'<>'2' or r->>'consent_created'<>'false' or r->>'leads_created'<>'false' or r->>'duplicate'<>'false' then
    raise exception 'wrong apply receipt: %',r;end if;
  again:=public.connect_product_contact_import_apply(a,req,rows,true);
  if again->>'duplicate'<>'true' or (again-'duplicate')<>(r-'duplicate') then raise exception 'apply not idempotent';end if;
  if (select count(*) from public.contacts where client_id=a)<>6 or
    (select count(*) from public.contacts where client_id=a and source='import')<>2 then raise exception 'wrong canonical contact writes';end if;
  if not exists(select 1 from public.contacts where client_id=a and first_name='Existing exact' and email='known@example.test') or
    not exists(select 1 from public.contacts where client_id=a and email='email-only@example.test' and phone_e164 is null) then
    raise exception 'existing contacts overwritten or enriched';end if;
  if not exists(select 1 from public.contacts where client_id=a and source='import' and email='new@example.test'
      and created_by=(select id from public.team_members where auth_user_id=auth.uid())) then raise exception 'wrong canonical creator';end if;
  -- A direct teammate write between preview/apply must invalidate the preview,
  -- never just silently treat its formerly ready row as an approved duplicate.
  perform public.connect_product_contact_import_preview(a,stale,late);
  insert into public.contacts(client_id,first_name,email,phone_e164,source)
    values(a,'Direct teammate contact','late@example.test','+12025550177','manual');
  begin perform public.connect_product_contact_import_apply(a,stale,late,true);
    raise exception 'stale contact plan accepted';exception when serialization_failure then null;end;
  if (select count(*) from public.contacts where client_id=a and email='late@example.test')<>1 then raise exception 'stale duplicate created';end if;
  -- Same identity in another client remains distinct, with separate digest and receipt.
  p:=public.connect_product_contact_import_preview(b,other,jsonb_build_array(rows->0));
  if p->>'ready'<>'1' then raise exception 'foreign tenant influenced identity matching';end if;
  r:=public.connect_product_contact_import_apply(b,other,jsonb_build_array(rows->0),true);
  if r->>'created'<>'1' then raise exception 'independent cross-tenant import did not save';end if;
end $$;

-- Portal user and active staff owner are deliberately not granted broad
-- team contact permission. Fixture first slice safely blocks both.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a009-000000000001"}',false);
do $$begin
  begin perform public.connect_product_contact_import_preview('00000000-0000-4000-b009-000000000001','00000000-0000-4000-d009-000000000011','[{"name":"Test","email":"test@example.test"}]');
    raise exception 'portal import accepted';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a009-000000000002"}',false);
do $$begin
  begin perform public.connect_product_contact_import_preview('00000000-0000-4000-b009-000000000001','00000000-0000-4000-d009-000000000012','[{"name":"Test","email":"test@example.test"}]');
    raise exception 'staff role bypassed contact guard';exception when insufficient_privilege then null;end;
  begin perform public.connect_product_contact_import_apply('00000000-0000-4000-b009-000000000001','00000000-0000-4000-d009-000000000001','[]',true);
    raise exception 'staff role replayed admin receipt';exception when insufficient_privilege then null;end;
end $$;
reset role;
reset session authorization;
do $$
declare a constant uuid:='00000000-0000-4000-b009-000000000001';b constant uuid:='00000000-0000-4000-b009-000000000002';
begin
  if has_table_privilege('authenticated','connect_baseline_private.contact_import_receipts','SELECT')
     or has_function_privilege('anon','public.connect_product_contact_import_preview(uuid,uuid,jsonb)','EXECUTE')
     or has_function_privilege('service_role','public.connect_product_contact_import_apply(uuid,uuid,jsonb,boolean)','EXECUTE') then
    raise exception 'unexpected contact import privilege';end if;
  if (select count(*) from public.contacts where client_id=a and source='import')<>2 or
    (select count(*) from public.contacts where client_id=b and source='import')<>1 then raise exception 'wrong per-tenant totals';end if;
  if exists(select 1 from public.inquiries where client_id in(a,b)) or
    exists(select 1 from public.communication_consents where client_id in(a,b)) or
    exists(select 1 from public.communication_conversations where client_id in(a,b)) or
    exists(select 1 from public.notification_jobs where client_id in(a,b)) then raise exception 'import created a lead, consent, conversation or alert';end if;
  if (select count(*) from connect_baseline_private.contact_import_receipts where client_id=a and applied_at is not null)<>1
    or (select count(*) from connect_baseline_private.contact_import_receipts where client_id=a and applied_at is null)<>1 then raise exception 'wrong receipt ledger';end if;
  if not exists(select 1 from connect_baseline_private.contact_import_receipts where client_id=a
    and preview::text not like '%example.test%' and result::text not like '%example.test%' and applied_at is not null) then
    raise exception 'unexpected raw contact data persisted in receipt';end if;
end $$;
\echo Compass Connect canonical contact preview, conflict review, authorized apply, stale protection, idempotent retry, no consent or lead creation: passed
