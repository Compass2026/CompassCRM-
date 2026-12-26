-- Local sandbox only. Seed synthetic prerequisites with triggers suspended,
-- then exercise the real service check, exclusions and planner as installed.
begin;
set local plpgsql.check_asserts=on;
set local compass.delivery_today='2027-02-01';
set local session_replication_role = replica;
do $$
declare cid uuid:='00000000-0000-4000-b000-00000000000a'; owner_id uuid; num int; acct uuid; kw uuid; old_slot uuid:=gen_random_uuid(); held jsonb; sample social_posts; slot content_plan_items;
begin
 select id into strict owner_id from team_members where auth_user_id='00000000-0000-4000-a000-000000000001';
 update clients set status='active',service_scope='full' where id=cid;
 insert into services(id,client_id,name,status,page_url)
 values('00000000-0000-4000-e000-00000000000a',cid,'Fixture service','approved','https://a.example.test/drains');
 insert into brand_boards (client_id,version,status,standing_cta,hard_rules) values (cid,101,'approved','Call today',array['test']);
 insert into page_groups(client_id,name,page_type,target_url,status,supporting_keyword_ids) values(cid,'Fixture drains','service','https://a.example.test/drains','approved','{}');
 insert into owner_page_checks(client_id,requested_url,url_norm,final_url,http_status,verdict,method,source_ref,checked_at) select cid,u,core_norm_url(u),u,200,'live','http','fixture',now()-interval '1 day' from (values('https://a.example.test/drains')) a(u);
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
 assert not authority_eligible(cid),'An owner directive must not skip verification';
 insert into authority_program_checks(client_id,channel,account_id,verified_by,pin)
 select cid,ch,a.id,owner_id,authority_program_pin(cid,null,ch,a.id)
 from unnest(array['facebook','google_business','blog','web_page']) ch
 left join social_accounts a on a.client_id=cid and a.platform::text=ch and a.publish_enabled;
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
 -- A V2 client has a held legacy item on the first V3 weekday.
 insert into client_delivery_standards(client_id,standard_id,effective_month,source_ref)
    select cid,id,'2027-02-01','Fixture monthly' from delivery_standards where version=1;
 insert into client_weekly_delivery_standards(client_id,standard_id,start_date,source_ref)
    select cid,id,'2027-02-01','Fixture weekly' from delivery_standards where version=2;
 insert into content_plan_items(id,client_id,week_start,planned_date,deliverable,channel,purpose,topic,standard_key,
    standard_month,standard_week,standard_week_seq,hold,hold_reason)
    values(old_slot,cid,'2027-03-08','2027-03-08','social','facebook','educational','Preserved item',
           'facebook_posts','2027-03-01','2027-03-08',1,'blocked','Original owner hold');
 select to_jsonb(i) into held from content_plan_items i where id=old_slot;
 num:=authority_run_daily();
 assert (select to_jsonb(i)=held from content_plan_items i where id=old_slot);
 assert (select count(*)=1 from content_plan_items where client_id=cid and channel='facebook' and planned_date='2027-03-08');
 if exists(select from tasks where key='authority-v3:error') then raise exception 'Daily failed: %',(select notes from tasks where key='authority-v3:error' limit 1); end if;
 assert num>0;
 assert (select count(*) from content_plan_items where client_id=cid and standard_week='2027-03-01' and authority_format is not null)=10;
 assert authority_run_daily()=0;
 -- Keep legacy scheduled work pristine. Change the quota for an untouched
 -- future week and prove that the same rule drives reporting and creation.
 perform set_config('compass.delivery_today','2027-03-01',true);
 insert into authority_standards select 'fixture_custom',id,1,1,2,1,0 from delivery_standards where version=3;
 update client_authority_packages set standard_code='fixture_custom' where client_id=cid;
 assert authority_limit(cid,'web_page')=0;
 assert plan_delivery_week(cid,'2027-04-05')=5;
 assert (select count(*)=5 and count(*) filter(where authority_format='reel')=1
    from content_plan_items where client_id=cid and standard_week='2027-04-05');
 assert (select sum(target)=5 from delivery_week_report(cid,'2027-04-05','2027-04-11'));
 assert (select count(*)=13 from content_plan_items where client_id=cid and standard_week='2027-03-01');
 update client_authority_packages set paused_at=now() where client_id=cid;
 assert plan_delivery_week(cid,'2027-04-12')=0;
 perform set_config('compass.delivery_today','2027-04-21',true);
 update client_authority_packages set paused_at=null,resume_week='2027-04-26' where client_id=cid;
 assert plan_delivery_week(cid,'2027-04-12')=0;
 assert plan_delivery_week(cid,'2027-04-19')=0;
 assert plan_delivery_week(cid,'2027-04-26')=5;
 assert not exists(select from content_plan_items where client_id=cid and standard_week in ('2027-04-12','2027-04-19'));
 -- An actual market mismatch must fail even with all five criteria checked.
 set local session_replication_role=replica;
 select id into strict kw from keywords where client_id=cid and keyword='test keyword 1';
 select id into strict acct from social_accounts where client_id=cid and platform='google_business' and publish_enabled;
 update keywords set city='South City' where id=kw;
 insert into gbp_location_markets(client_id,social_account_id,market,kind,source_ref)
 values(cid,acct,'North City','office','Fictional office');
 set local session_replication_role=origin;
 sample.client_id:=cid;sample.keyword_id:=kw;sample.social_account_id:=acct;sample.platform:='google_business';
 sample.service_id:='00000000-0000-4000-e000-00000000000a';
 begin perform authority_social_check(sample,slot);raise exception 'wrong market accepted';
 exception when others then if sqlerrm not like 'market_not_applicable%' and sqlerrm not like 'market_unverified%' then raise;end if;end;
 update authority_rollout set enabled=false;
 assert not authority_eligible(cid);
 assert authority_run_daily()=0;
 assert not exists(select from plans where client_id=cid);
 assert not exists(select from client_entitlement_overrides where client_id=cid);
 assert not exists(select from social_posts where client_id=cid);
 raise notice 'Package bridge passed. Unverified, confirmed, excluded, admitted, repeated and paused.';
end $$;
rollback;
