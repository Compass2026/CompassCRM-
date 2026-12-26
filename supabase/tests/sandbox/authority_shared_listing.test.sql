-- Fictional client with three independent brand workspaces sharing a GBP.
begin;
set local plpgsql.check_asserts=on;
set local compass.delivery_today='2027-01-01';
do $$
declare
  c uuid:=gen_random_uuid();
  acc uuid:=gen_random_uuid();
  s uuid;
  w date:='2027-01-04';
  brand text;
begin
  insert into clients(id,name,status,service_scope) values(c,'Fictional training group','launching','full');
  set local session_replication_role=replica;
  foreach brand in array array['green','orange','blue'] loop
    s:=gen_random_uuid();
    insert into services(id,client_id,name,status,page_url)
      values(s,c,brand,'approved','https://'||brand||'.example.test/training');
    insert into client_brand_workspaces(client_id,slug,name,website_url,phone,service_ids,status,approved_by,approved_at)
      values(c,brand,'Training '||brand,'https://'||brand||'.example.test','5555555555',array[s],
             'approved',(select id from team_members limit 1),now());
  end loop;
  insert into client_brand_workspaces(client_id,slug,name,website_url,phone,service_ids,status)
    values(c,'unfinished','Draft site','https://unfinished.example.test','5555555555',array[s],'draft');
  insert into social_accounts(id,client_id,platform,display_name,external_account_id,publish_provider,publish_account_id,publish_page_id,publish_verified_at,publish_enabled)
    values(acc,c,'google_business','Shared listing','locations/9393','zernio',repeat('c',24),'locations/9393',now(),false);
  insert into publisher_client_transports(client_id,gbp_transport,changed_by_kind) values(c,'zernio','publisher');
  set local session_replication_role=origin;
  insert into client_delivery_standards(client_id,standard_id,effective_month,source_ref)
    select c,id,w-3,'Test' from delivery_standards where version=1;
  insert into client_weekly_delivery_standards(client_id,standard_id,start_date,source_ref)
    select c,id,w,'Test' from delivery_standards where version=3;
  assert (select count(*)=3 and sum(gbp_overflow)=10 and count(gbp_overflow)=1
    from delivery_week_report(c,w,w+6) where deliverable='gbp_posts' and unit_kind='brand');
  assert plan_delivery_week(c,w)=39;
  assert plan_delivery_week(c,w)=0;
  assert (select count(*) from (select brand_workspace_id from content_plan_items where client_id=c and standard_week=w
    group by brand_workspace_id having count(*) filter(where authority_format='reel')=2
    and count(*) filter(where authority_format='facebook_still')=3
    and count(*) filter(where authority_format='gbp_still')=5
    and count(*) filter(where standard_key='blog_posts')=3) checks)=3;
  assert not exists(select from content_plan_items where client_id=c and extract(isodow from planned_date)>5);
  assert (select count(*) from content_plan_items where client_id=c and standard_key='gbp_posts'
      and gbp_slot_capacity_problem(id,acc) is not null)=10;
  assert (select sum(over_capacity)=10 from delivery_week_report(c,w,w+6) where deliverable='gbp_posts');
  assert not exists(select from social_posts where client_id=c);
  assert not exists(select from content_plan_items i join client_brand_workspaces b on b.id=i.brand_workspace_id where i.client_id=c and b.status='draft');
end $$;
rollback;
\echo Independent three-brand weekly targets and shared destination limits passed
