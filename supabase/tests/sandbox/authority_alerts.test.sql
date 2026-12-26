begin;
set local plpgsql.check_asserts=on;
do $$
declare c uuid:=gen_random_uuid(); rid uuid; baseline bigint;
begin
 insert into clients(id,name,service_scope,status) values(c,'Fictional rank client','map_tracking','paused');
 update clients set service_scope='full',status='launching' where id=c;
 assert exists(select from client_authority_packages where client_id=c and source='onboarding');
 assert exists(select from client_onboarding_items where client_id=c and item_key='authority_package' and status='not_started');
 select count(*) into baseline from authority_rollout_history;
 update authority_rollout set starts=starts+7;
 assert (select count(*)=baseline+1 from authority_rollout_history);
 assert not has_table_privilege('authenticated','authority_rollout_history','update');
 insert into rank_runs(client_id,triggered_by,status,error) values(c,'manual','failed','402');
 assert not exists(select from tasks where client_id=c and key='rank-sync:failed');
 insert into rank_runs(client_id,triggered_by,status,error) values(c,'cron','failed','post 402');
 assert (select count(*)=1 and bool_and(notes like '%402%') from tasks where client_id=c and key='rank-sync:failed');
 insert into rank_runs(client_id,triggered_by,status) values(c,'cron','running') returning id into rid;
 update rank_runs set status='failed',error='collection timeout' where id=rid;
 assert (select count(*)=1 and bool_and(notes like '%'||rid::text||'%') from tasks where client_id=c and key='rank-sync:failed');
 perform authority_task(c,'error','First','first',current_date);
 perform authority_task(c,'error','Second','second',current_date);
 assert (select count(*)=1 and min(notes)='second' from tasks where client_id=c and key='authority-v3:error');
end $$;
rollback;
\echo Rank incident deduplication, rollout history, upgrade and updated task details passed
