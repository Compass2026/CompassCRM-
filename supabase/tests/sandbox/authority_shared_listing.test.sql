-- No provider calls. Three sites, one listing, two Pages and a draft.
begin;
set local plpgsql.check_asserts=on;
set local compass.delivery_today='2026-12-01';
do $$
declare
 c uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); page uuid; b uuid; s uuid;
 w date:='2026-12-28'; admin_id uuid; missed uuid; issued int; i int;
begin
 select id into strict admin_id from team_members where auth_user_id='00000000-0000-4000-a000-000000000001';
 insert into clients(id,name,status,service_scope) values(c,'Fictional training group','launching','full');
 update authority_rollout set enabled=true,approver=admin_id,pilot_clients=array[c],starts=w;
 set local session_replication_role=replica;
 insert into social_accounts(id,client_id,platform,display_name,external_account_id,publish_provider,publish_account_id,
   publish_page_id,publish_verified_at,publish_enabled,publish_enabled_by,publish_health)
 values(a,c,'google_business','Shared listing','locations/9393','zernio',repeat('c',24),'locations/9393',now(),true,admin_id,'{"status":"healthy"}');
 insert into publisher_client_transports(client_id,gbp_transport,changed_by_kind) values(c,'zernio','publisher');
 for i in 1..3 loop
   s:=gen_random_uuid(); b:=gen_random_uuid(); page:=null;
   insert into services(id,client_id,name,status,page_url) values(s,c,'Brand '||i,'approved','https://site'||i||'.example.test/training');
   if i<>3 then
     page:=gen_random_uuid();
     insert into social_accounts(id,client_id,platform,display_name,external_account_id,publish_provider,publish_account_id,
       publish_page_id,publish_verified_at,publish_enabled,publish_enabled_by,publish_health)
       values(page,c,'facebook','Page '||i,'90000'||i,'zernio',repeat(i::text,24),'90000'||i,now(),true,admin_id,'{"status":"healthy"}');
   else missed:=b; end if;
   insert into client_brand_workspaces(id,client_id,slug,name,website_url,phone,service_ids,status,approved_by,approved_at,facebook_account_id)
     values(b,c,'brand'||i,'Training '||i,'https://site'||i||'.example.test','5555555555',array[s],'approved',admin_id,now(),page);
   insert into keywords (client_id,keyword,intent,is_active,service_id)
    select c,'training '||i||' topic '||j,'commercial',true,s from generate_series(1,50) j;
   insert into core_keyword_lists(client_id,brand_workspace_id,version,status,keyword_ids,source_ref,approved_by,approved_at)
    values(c,b,i,'approved',array(select id from keywords where client_id=c and service_id=s),'Fixture list',admin_id,now());
   insert into authority_program_checks(client_id,brand_id,channel,account_id,verified_by,pin)
    select c,b,ch,aid,admin_id,authority_program_pin(c,b,ch,aid) from
     (values ('facebook',page),('google_business',a),('blog',null::uuid),('web_page',null::uuid)) v(ch,aid)
      where ch<>'facebook' or page is not null;
 end loop;
 s:=gen_random_uuid(); insert into services(id,client_id,name,status,page_url) values(s,c,'Fourth','approved','https://unfinished.example.test/training');
 insert into client_brand_workspaces(client_id,slug,name,website_url,phone,service_ids,status)
  values(c,'unfinished','Draft site','https://unfinished.example.test','5555555555',array[s],'draft');
 set local session_replication_role=origin;
 issued:=authority_run_daily();
 if exists(select from tasks where client_id=c and key='authority-v3:error') then
   raise exception 'Daily failed %',(select notes from tasks where client_id=c and key='authority-v3:error'); end if;
 assert issued>0;
 assert exists(select from tasks where client_id=c and key='authority-v3:program:'||missed||':facebook' and notes like '%Facebook Page%');
 assert plan_delivery_week(c,w)=0;
 assert (select count(*)=10 from content_plan_items where client_id=c and standard_week=w and channel='facebook');
 assert not exists(select from content_plan_items where client_id=c and brand_workspace_id=missed and channel='facebook');
 assert (select count(*)=9 from content_plan_items where client_id=c and standard_week=w and standard_key='blog_posts');
 assert (select count(*)=5 and count(distinct planned_date)=5 from content_plan_items where client_id=c and standard_week=w and channel='google_business');
 assert (select array_agg(n order by n)=array[1,2,2]::bigint[] from
     (select count(*) n from content_plan_items where client_id=c and standard_week=w and channel='google_business' group by brand_workspace_id) t);
 assert (select count(*)=3 from (select brand_workspace_id from content_plan_items where client_id=c and channel='google_business'
     and standard_week between w and w+14 group by brand_workspace_id having count(*)=5) t);
 assert (select sum(target)=5 and sum(gbp_overflow)=0 and count(gbp_overflow)=1
     from delivery_week_report(c,w,w+6) where deliverable='gbp_posts' and unit_kind='brand');
 assert not exists(select from content_plan_items i join client_brand_workspaces z on z.id=i.brand_workspace_id where i.client_id=c and z.status='draft');
 -- Simulate a separately approved new brand, without granting any channel.
 set local session_replication_role=replica;
 update client_brand_workspaces set status='approved',approved_by=admin_id,approved_at=now() where client_id=c and status='draft';
 set local session_replication_role=origin;
 assert not exists(select from authority_programs(c) where label='Draft site' and issue is null);
 assert (select count(*)=5 from authority_week_cells(c,w) where ch='google_business');
 assert not exists(select from social_posts where client_id=c);
end $$;
rollback;
\echo Shared listing rotation, missing Page isolation, unverified fourth site and new year passed
