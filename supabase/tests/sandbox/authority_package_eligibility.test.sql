-- Local sandbox only. Seed synthetic prerequisites with triggers suspended,
-- then exercise the real service check, exclusions and planner as installed.
begin;
set local plpgsql.check_asserts=on;
set local compass.delivery_today='2027-02-01';
set local session_replication_role = replica;
do $$
declare cid uuid:='00000000-0000-4000-b000-00000000000a'; owner_id uuid; num int;
begin
 select id into strict owner_id from team_members where auth_user_id='00000000-0000-4000-a000-000000000001';
 update clients set status='active',service_scope='full' where id=cid;
 insert into services(id,client_id,name,status)
 values('00000000-0000-4000-e000-00000000000a',cid,'Fixture service','approved');
 insert into brand_boards (client_id,version,status,standing_cta,hard_rules) values (cid,101,'approved','Call today',array['test']);
 insert into keywords (client_id,keyword,intent,is_active,service_id)
 select cid,'test keyword '||i,'commercial',true,'00000000-0000-4000-e000-00000000000a' from generate_series(1,50) i;
 insert into core_keyword_lists (client_id,version,status,keyword_ids,source_ref,approved_by,approved_at)
 values (cid,1,'approved',array(select id from keywords where client_id=cid and keyword like 'test keyword %'),'Sandbox core list',owner_id,now());
 insert into publisher_client_transports(client_id,gbp_transport,changed_by_kind) values(cid,'zernio','publisher');
 insert into social_accounts(client_id,platform,display_name,external_account_id,publish_provider,publish_account_id,publish_enabled_by,publish_page_id,publish_account_name,publish_verified_at,publish_enabled,publish_health)
 values(cid,'facebook','Facebook test','12345','zernio',repeat('b',24),owner_id,'12345','Facebook test',now(),true,'{"status":"healthy"}'),
 (cid,'google_business','Google test','locations/12345','zernio',repeat('c',24),owner_id,'locations/12345','Google test',now(),true,'{"status":"healthy"}');
 set local session_replication_role=origin;
 assert not authority_eligible(cid);
 update authority_rollout set enabled=true,approver=owner_id,pilot_clients=array[cid],excluded_clients=array[cid];
 assert not authority_eligible(cid);
 update authority_rollout set excluded_clients='{}';
 -- A new assignment alone cannot satisfy the check.
 assert exists(select from client_authority_packages where client_id=cid and source='onboarding');
 assert not authority_eligible(cid);
 update client_authority_packages set source='owner_directive',source_ref='Synthetic existing client confirmation' where client_id=cid;
 assert authority_service_in_scope(cid);
 assert authority_eligible(cid);
 -- All connections stay healthy. No package must fail before *any* task.
 update authority_rollout set all_eligible=true;
 delete from client_authority_packages where client_id=cid;
 assert not authority_eligible(cid);
 select count(*) into num from tasks where client_id=cid;
 perform authority_run_daily();
 assert (select count(*) from tasks where client_id=cid)=num;
 assert not exists(select from content_plan_items where client_id=cid);
 assert not exists(select from client_weekly_delivery_standards where client_id=cid);
 insert into client_authority_packages(client_id,source,source_ref) values(cid,'owner_directive','Fictional verified scope');
 insert into authority_work_exclusions values(cid,'Custom e-commerce scope',now());
 assert not authority_eligible(cid);
 perform authority_run_daily();
 assert (select count(*) from tasks where client_id=cid)=num;
 delete from authority_work_exclusions where client_id=cid;
 update authority_rollout set all_eligible=false;
 assert authority_eligible(cid);
 update authority_rollout set excluded_clients=array[cid];
 assert not authority_eligible(cid);
 update authority_rollout set excluded_clients='{}';
 num:=authority_run_daily();
 if exists(select from tasks where key='authority-v3:error') then raise exception 'Daily failed: %',(select notes from tasks where key='authority-v3:error' limit 1); end if;
 assert num>0;
 assert (select count(*) from content_plan_items where client_id=cid and standard_week='2027-03-01' and authority_format is not null)=10;
 assert authority_run_daily()=0;
 update authority_rollout set enabled=false;
 assert not authority_eligible(cid);
 assert authority_run_daily()=0;
 assert not exists(select from plans where client_id=cid);
 assert not exists(select from client_entitlement_overrides where client_id=cid);
 assert not exists(select from social_posts where client_id=cid);
 raise notice 'Package bridge passed. Unverified, confirmed, excluded, admitted, repeated and paused.';
end $$;
rollback;
