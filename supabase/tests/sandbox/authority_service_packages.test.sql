-- Synthetic resettable sandbox only. Do not make live campaign changes.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
  a uuid := gen_random_uuid();
  m uuid := gen_random_uuid();
  reviewer uuid := '00000000-0000-4000-a000-000000000001';
begin
  assert (select prosrc like '%public.client_entitlements_for(p_client)%'
    and replace(prosrc, 'public.client_entitlements_for(p_client)', '') !~* '(entitlement|stripe|billing|invoice|plans|payment|subscription)'
    from pg_proc where oid='public.authority_service_in_scope(uuid)'::regprocedure);
  insert into clients(id,name,service_scope,status) values
    (a,'Fictional weekly account','full','launching'),(m,'Fictional map account','map_tracking','paused');
  assert exists(select from client_authority_packages where client_id=a and source='onboarding'
    and (facebook_stills,facebook_reels,gbp_stills,blogs,monthly_refreshes)=(3,2,5,3,1));
  assert not exists(select from client_authority_packages where client_id=m);
  assert not authority_service_in_scope(a);
  assert not authority_service_in_scope(m);
  assert not has_table_privilege('authenticated','client_authority_packages','insert,update,delete');
  assert not has_table_privilege('anon','client_authority_packages','select');
  assert not has_function_privilege('authenticated','authority_service_in_scope(uuid)','execute');
  assert not has_function_privilege('service_role','assign_new_authority_package()','execute');
  assert exists(select from client_onboarding_items where client_id=a and item_key='authority_package'
    and required and status='not_started');
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'role','authenticated')::text,true);
  set local role authenticated;
  update client_onboarding_items set status='verified', evidence_note='Approved service scope on file'
    where client_id=a and item_key='authority_package';
  perform enroll_client_onboarding(a);
  assert (select count(*) from client_authority_packages where client_id=a)=1;
  reset role;
  assert authority_service_in_scope(a);
  update client_authority_packages set paused_at=now() where client_id=a;
  assert not authority_service_in_scope(a);
  update client_authority_packages set paused_at=null, source='owner_directive' where client_id=a;
  assert authority_service_in_scope(a);
  assert not exists(select from plans where client_id=a);
  assert not exists(select from client_agreement_events where client_id=a);
  assert not exists(select from client_entitlement_overrides where client_id=a);
  assert not exists(select from content_plan_items where client_id=a);
  assert not exists(select from social_posts where client_id=a);
  assert not exists(select from client_weekly_delivery_standards where client_id=a);
  insert into client_entitlement_overrides(client_id,service_key,service_kind,enabled,reason)
    values(a,'gbp','feature',false,'Explicitly excluded in fictional agreement');
  assert not authority_service_in_scope(a);
end $$;
rollback;
\echo Operational service package, exclusions, onboarding, access and billing isolation passed
