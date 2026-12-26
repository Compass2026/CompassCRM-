-- Run as supabase_admin against the local portal sandbox only. Real review
-- triggers, storage RLS, planner and scheduler. Fixtures roll back together.
\c - supabase_admin
begin;
set local plpgsql.check_asserts=on;
insert into auth.users(id,email) values('a0500000-0000-4000-a000-000000000002','reviewer@compassmarketing.ai');
insert into team_members(auth_user_id,name,email,role)
 values('a0500000-0000-4000-a000-000000000002','Fictional Reviewer','reviewer@compassmarketing.ai','member');
do $$
begin
 begin perform authority_points('{"score":100}'); raise exception 'raw score accepted';
 exception when others then if sqlerrm not like 'Use the five%' then raise; end if; end;
 begin perform authority_text_check('Check teh spelling'); raise exception 'missed typo';
 exception when others then if sqlerrm not like 'Proofread%' then raise; end if; end;
end $$;
set local compass.delivery_today='2027-02-01';
do $$
declare
 cid uuid:='00000000-0000-4000-b000-00000000000a';
 uid uuid:='00000000-0000-4000-a000-000000000001';
 svc uuid:=gen_random_uuid(); acc uuid:=gen_random_uuid();
 owner_id uuid; pid uuid; result jsonb; item jsonb; k uuid; n int;
begin
 assert authority_run_daily()=0;
 assert not authority_eligible(cid);
 assert authority_format_for('facebook','2027-03-02')='reel';
 assert authority_format_for('facebook','2027-03-06') is null;
 assert authority_format_for('google_business','2027-03-02')='gbp_still';
 assert not has_function_privilege('anon','authority_batch(uuid,text,jsonb)','execute');
 assert not has_function_privilege('authenticated','authority_run_daily()','execute');
 assert not has_table_privilege('authenticated','authority_quality','insert');
 assert not has_table_privilege('authenticated','authority_rollout','update');
 update authority_rollout set enabled=true, pilot_clients=array[cid],approver=(select id from team_members where auth_user_id=uid);
 assert not authority_eligible(cid);
 perform authority_run_daily();
 assert not exists(select from client_weekly_delivery_standards where client_id=cid);
 -- Populate fictitious upstream prerequisites, then exercise real enrollment.
 set local session_replication_role=replica;
 select id into strict owner_id from team_members where auth_user_id='00000000-0000-4000-a000-000000000001';
 update clients set status='active',service_scope='full' where id=cid;
 insert into services(id,client_id,name,status,page_url)
 values(svc,cid,'Fixture service','approved','https://a.example.test/drains');
 insert into brand_boards (client_id,version,status,standing_cta,hard_rules) values (cid,101,'approved','Call today',array['test']);
 insert into page_groups(client_id,name,page_type,target_url,status,supporting_keyword_ids) values(cid,'Fixture drains','service','https://a.example.test/drains','approved','{}');
 insert into owner_page_checks(client_id,requested_url,url_norm,final_url,http_status,verdict,method,source_ref,checked_at) select cid,u,core_norm_url(u),u,200,'live','http','fixture',now()-interval '1 day' from (values('https://a.example.test/drains')) a(u);
 insert into keywords (client_id,keyword,intent,is_active,service_id)
 select cid,'test keyword '||i,'commercial',true,svc from generate_series(1,50) i;
 insert into core_keyword_lists (client_id,version,status,keyword_ids,source_ref,approved_by,approved_at)
 values (cid,1,'approved',array(select id from keywords where client_id=cid and keyword like 'test keyword %'),'Sandbox core list',owner_id,now());
 insert into publisher_client_transports(client_id,gbp_transport,changed_by_kind) values(cid,'zernio','publisher');
 insert into social_accounts(client_id,platform,display_name,external_account_id,publish_provider,publish_account_id,publish_enabled_by,publish_page_id,publish_account_name,publish_verified_at,publish_enabled,publish_health)
 values(cid,'facebook','Facebook test','100001','zernio',repeat('a',24),owner_id,'100001','Facebook test',now(),true,'{"status":"healthy"}'),
 (cid,'google_business','Google test','locations/12345','zernio',repeat('c',24),owner_id,'locations/12345','Google test',now(),true,'{"status":"healthy"}');
 set local session_replication_role=origin;
 update client_authority_packages set source='owner_directive',source_ref='Fixture confirmation' where client_id=cid;
 assert not authority_eligible(cid),'An owner directive must not skip verification';
 insert into authority_program_checks(client_id,channel,account_id,verified_by,pin)
 select cid,ch,a.id,owner_id,authority_program_pin(cid,null,ch,a.id)
 from unnest(array['facebook','google_business','blog','web_page']) ch
 left join social_accounts a on a.client_id=cid and a.platform::text=ch and a.publish_enabled;
 assert authority_eligible(cid);
  perform authority_run_daily();
 if exists(select from tasks where key='authority-v3:error') then raise exception 'Daily failed: %',(select notes from tasks where key='authority-v3:error' limit 1); end if;
 assert (select count(*) from content_plan_items where client_id=cid and standard_week='2027-03-01' and authority_format='reel')=2;
 assert (select count(*) from content_plan_items where client_id=cid and standard_week='2027-03-01' and authority_format='facebook_still')=3;
 assert (select count(*) from content_plan_items where client_id=cid and standard_week='2027-03-01' and authority_format='gbp_still')=5;
 assert (select count(*) from content_plan_items where client_id=cid and standard_week='2027-03-01' and standard_key='blog_posts')=3;
 assert authority_run_daily()=0;
 assert (select count(*) from tasks where key='authority-v3:coverage' and client_id=cid)=1;
 assert not exists(select from tasks where key='authority-v3:error');
 select id into strict k from keywords where client_id=cid and keyword='test keyword 1';
 select id into strict acc from social_accounts where client_id=cid and external_account_id='100001';
 insert into app_settings(key,value) values('publisher',jsonb_build_object('enabled',true,'clients',jsonb_build_array(cid)))
 on conflict(key) do update set value=excluded.value;
 insert into social_posts(client_id,platform,search_intent,service_id,social_account_id,keyword_id,copy,crm_facts_only)
 values(cid,'facebook','navigational',svc,acc,k,'Questions about your kitchen drain? Tell our team what you have noticed and ask about a visit.',true) returning id into pid;
 update content_plan_items set social_post_id=pid where client_id=cid and authority_format='reel' and planned_date='2027-03-02';
 update social_posts set review_status='in_review' where id=pid;
 perform set_config('v3test.post',pid::text,true);
 perform set_config('v3test.account',acc::text,true);
end $$;
set session authorization authenticator;
set role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select set_config('compass.publish_binding','bind',true);
update social_accounts set publish_provider='zernio',publish_account_id=repeat('a',24),
 publish_enabled_by=(select id from team_members where auth_user_id='00000000-0000-4000-a000-000000000001'),
 publish_page_id=external_account_id,publish_account_name=display_name,publish_verified_at=now(),publish_enabled=true,
 publish_health='{"status":"healthy","tokenValid":true,"postingGranted":true}' where id=current_setting('v3test.account')::uuid;
reset role;
reset session authorization;
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000011"}',true);
do $$
begin
 begin perform authority_calendar(gen_random_uuid(),current_date); raise exception 'portal calendar leaked'; exception when insufficient_privilege then null; end;
 begin perform authority_batch(gen_random_uuid(),'grade','[]'); raise exception 'portal write'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',true);
do $$
declare cid uuid:='00000000-0000-4000-b000-00000000000a'; pid uuid:=current_setting('v3test.post')::uuid;
 item jsonb; prior jsonb; bad jsonb; result jsonb; sha text:=repeat('a',64);
begin
 select j into strict item from jsonb_array_elements(authority_calendar(cid,'2027-03-01')->'rows') j where j->>'post'=pid::text;
 assert item->>'issue'='Attach exactly one Reel and remove stills.',coalesce(item->>'issue','no issue');
 assert (item->>'publish_at')::timestamptz='2027-03-02 16:00+00'::timestamptz;
 assert exists(select from jsonb_array_elements(authority_calendar(cid,'2027-03-01')->'rows') j
               where j->>'day'='2027-03-16' and (j->>'publish_at')::timestamptz='2027-03-16 15:00+00'::timestamptz);
 insert into storage.objects(bucket_id,name) values ('authority-reels',cid||'/'||pid||'/'||sha||'.mp4');
 perform authority_batch(cid,'attach',jsonb_build_array(item||jsonb_build_object('hash',sha)));
 prior:=item;
 select j into strict item from jsonb_array_elements(authority_calendar(cid,'2027-03-01')->'rows') j where j->>'post'=pid::text;
 assert item->>'issue' is null,item->>'issue';
 assert item->'media'->'reel'->>'content_hash'=sha;
 assert prior->>'pin'<>item->>'pin';
 begin perform authority_batch(cid,'approve',jsonb_build_array(prior)); raise exception 'stale approved';
 exception when others then if sqlerrm not like 'Calendar changed%' then raise; end if; end;
 perform authority_batch(cid,'grade',jsonb_build_array(item||'{"criteria":{"rights":true,"accuracy":true,"clarity":true,"local":false,"action":false},"evidence":"needs work"}'::jsonb));
 select j into strict item from jsonb_array_elements(authority_calendar(cid,'2027-03-01')->'rows') j where j->>'post'=pid::text;
 begin perform authority_batch(cid,'schedule',jsonb_build_array(item)); raise exception 'bad grade approved';
 exception when others then if sqlerrm not like 'Review the current%' then raise; end if; end;
 perform authority_batch(cid,'grade',jsonb_build_array(item||'{"criteria":{"rights":true,"accuracy":true,"clarity":true,"local":true,"action":true},"evidence":"Approved source and CTA checked"}'::jsonb));
 select j into strict item from jsonb_array_elements(authority_calendar(cid,'2027-03-01')->'rows') j where j->>'post'=pid::text;
 begin perform authority_batch(cid,'schedule',jsonb_build_array(item));raise exception 'self approval accepted';
 exception when others then if sqlerrm not like 'A different teammate%' then raise; end if; end;
 perform set_config('request.jwt.claims','{"role":"authenticated","sub":"a0500000-0000-4000-a000-000000000002"}',true);
 perform authority_batch(cid,'grade',jsonb_build_array(item||'{"criteria":{"rights":true,"accuracy":true,"clarity":true,"local":true,"action":true},"evidence":"Approved source and CTA checked"}'::jsonb));
 select j into strict item from jsonb_array_elements(authority_calendar(cid,'2027-03-01')->'rows') j where j->>'post'=pid::text;
 perform set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',true);
 bad:=item||'{"id":"ffffffff-ffff-ffff-ffff-ffffffffffff"}'::jsonb;
 begin perform authority_batch(cid,'schedule',jsonb_build_array(item,bad)); raise exception 'non-atomic batch';
 exception when no_data_found then null; end;
 assert (select review_status='in_review' from social_posts where id=pid);
 perform authority_batch(cid,'schedule',jsonb_build_array(item));
 assert (select approved_snapshot->>'authority_day'='2027-03-02' and approved_snapshot->'reel'->>'content_hash'=sha and publish_status='scheduled'
   and scheduled_at='2027-03-02 16:00+00'::timestamptz from social_posts where id=pid);
 assert (select sum(scheduled) from social_history_authority_performance where client_id=cid)=1;
end $$;
reset role;
reset session authorization;
do $$
begin
 begin perform authority_media_check((select authority_reel_hash from social_posts where id=current_setting('v3test.post')::uuid),1080,1920,null,null);
   raise exception 'duplicate accepted';
 exception when others then if sqlerrm not like 'This file already%' then raise; end if; end;
end $$;
rollback;
\echo V3 planner, access, Reel approval, DST, atomicity and reporting passed
