-- Disposable release-candidate-only tests; no real people, no provider calls.
\set ON_ERROR_STOP on
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-a011-000000000001','release-staff-fence@example.test',now()),
 ('00000000-0000-4000-a011-000000000002','release-replacement@example.test',now()),
 ('00000000-0000-4000-a011-000000000003','release-race@example.test',now());
insert into connect_baseline_private.staff_members(id,client_id,auth_user_id,display_name,role,active)
 values('00000000-0000-4000-c011-000000000001','00000000-0000-4000-b001-0000000000ca',
 '00000000-0000-4000-a011-000000000001','Synthetic fence staff','rep',false);
do $test$
declare c constant uuid:='00000000-0000-4000-b001-0000000000ca';
begin
  begin
    insert into connect_baseline_private.staff_members(client_id,auth_user_id,display_name,role,active)
      values(c,'00000000-0000-4000-a001-0000000000ca','Legacy portal collision','rep',true);
    raise exception 'legacy portal became staff';
  exception when insufficient_privilege then
    if sqlerrm<>'connect_identity_space_conflict' then raise;end if;
  end;
  begin
    insert into connect_baseline_private.staff_members(client_id,auth_user_id,display_name,role,active)
      values(c,'00000000-0000-4000-a000-000000000001','Legacy team collision','rep',true);
    raise exception 'legacy team became staff';
  exception when insufficient_privilege then
    if sqlerrm<>'connect_identity_space_conflict' then raise;end if;
  end;
  begin
    insert into public.portal_users(client_id,email,name,is_active,access_scope)
      values(c,'release-staff-fence@example.test','Staff to portal collision',true,'full');
    raise exception 'staff inherited legacy full portal';
  exception when insufficient_privilege then
    if sqlerrm<>'connect_identity_space_conflict' then raise;end if;
  end;
  begin
    insert into public.team_members(name,email,role)
      values('Staff to team collision','release-staff-fence@example.test','member');
    raise exception 'staff inherited team access';
  exception when insufficient_privilege then
    if sqlerrm<>'connect_identity_space_conflict' then raise;end if;
  end;
  begin
    update connect_baseline_private.staff_members set auth_user_id='00000000-0000-4000-a011-000000000002'
      where id='00000000-0000-4000-c011-000000000001';
    raise exception 'staff history identity reassigned';
  exception when insufficient_privilege then
    if sqlerrm<>'staff_actor_identity_immutable' then raise;end if;
  end;
  if exists(select 1 from connect_baseline_private.auth_identity_space
    where auth_user_id='00000000-0000-4000-a011-000000000002') then raise exception 'rejected identity left a claim';end if;
  if has_table_privilege('authenticated','connect_baseline_private.auth_identity_space','select')
    or has_table_privilege('service_role','connect_baseline_private.staff_identity_links','insert')
    or has_function_privilege('authenticated','connect_baseline_private.guard_identity_space()','execute') then
    raise exception 'identity fence exposed';
  end if;
end $test$;

-- Keep the original read/send safety model: legacy source/token routine remains
-- usable by exact service role, manual source rejects provider lookups, and
-- dedicated Compass internal settings cannot enable delivery/AI/billing.
do $test$
begin
  if exists(select 1 from connect_baseline_private.baseline_settings
    where outbound_enabled or ai_actions_enabled or billing_enabled) then raise exception 'release candidate enabled external side effect';end if;
  if (select count(*) from public.portal_users where auth_user_id='00000000-0000-4000-a001-0000000000ca')<>1 then
    raise exception 'legacy portal was modified';end if;
end $test$;
select 'connect release candidate identity and activation fence checks passed' as result;
