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
  brand text; owner_id uuid; rows_in jsonb; shifted jsonb; keys uuid[]; bid uuid;
begin
  insert into clients(id,name,status,service_scope) values(c,'Fictional training group','launching','full');
  select id into strict owner_id from team_members where auth_user_id='00000000-0000-4000-a000-000000000001';
  update client_authority_packages set source='owner_directive' where client_id=c;
  set local session_replication_role=replica;
  foreach brand in array array['safety','forklift-training','heavy-equipment-training'] loop
    s:=gen_random_uuid();
    insert into services(id,client_id,name,status,page_url)
      values(s,c,brand,'approved','https://'||brand||'.example.test/training');
    insert into client_brand_workspaces(client_id,slug,name,website_url,phone,service_ids,status,approved_by,approved_at)
      values(c,brand,'Training '||brand,'https://'||brand||'.example.test','5555555555',array[s],
             'approved',(select id from team_members limit 1),now()) returning id into bid;
    with made as (insert into keywords(client_id,keyword,intent,is_active,service_id)
      select c,brand||' keyword '||j,'commercial',true,s from generate_series(1,50) j returning id)
      select array_agg(id) into keys from made;
    insert into core_keyword_lists(client_id,brand_workspace_id,version,status,keyword_ids,source_ref,approved_by,approved_at)
      values(c,bid,1,'approved',keys,'Fictional core list',owner_id,now());
  end loop;
  insert into social_accounts(id,client_id,platform,display_name,external_account_id,publish_provider,publish_account_id,publish_page_id,publish_verified_at,publish_enabled,publish_health)
    values(acc,c,'google_business','Shared listing','locations/9393','zernio',repeat('c',24),'locations/9393',now(),false,'{"status":"healthy"}');
  insert into publisher_client_transports(client_id,gbp_transport,changed_by_kind) values(c,'zernio','publisher');
  set local session_replication_role=origin;
  insert into client_delivery_standards(client_id,standard_id,effective_month,source_ref)
    select c,id,w-3,'Test' from delivery_standards where version=1;
  insert into client_weekly_delivery_standards(client_id,standard_id,start_date,source_ref)
    select c,id,w,'Test' from delivery_standards where version=2;
  select jsonb_agg(jsonb_build_object('day',d,'slug',slug,'hour',hh,'term',slug||' keyword '||n,
      'topic',slug||' story '||n,'caption','An original customer question about training for '||slug||' and team '||n||'.',
      'url','https://'||slug||'.example.test/training?utm_source=google&utm_medium=organic&utm_campaign=gbp30_20270104&utm_content='
       ||slug||'_'||to_char(d,'YYYYMMDD')||'_'||hh) order by d,hh)
  into rows_in from (select w+j as d,row_number() over(order by j) n from generate_series(0,29) j where extract(isodow from w+j)<=5) days
     cross join (values('safety',8),('forklift-training',12),('heavy-equipment-training',16)) t(slug,hh);
  assert not has_function_privilege('authenticated','reserve_gbp_windows(uuid,uuid,date,uuid,text,jsonb)','execute');
  assert not has_table_privilege('authenticated','gbp_window_pilots','update');
  assert not has_function_privilege('authenticated','gbp_window_receipts(uuid)','execute');
  begin
    perform reserve_gbp_windows(c,acc,w,owner_id,'Local only',jsonb_set(rows_in,'{0,hour}','12'));
    raise exception 'Invalid time accepted';
  exception when others then if sqlerrm not like 'Invalid day or division%' then raise; end if; end;
  begin
    perform reserve_gbp_windows(c,acc,w,owner_id,'Local only',jsonb_set(rows_in,'{1,caption}',rows_in->0->'caption'));
    raise exception 'Duplicate accepted';
  exception when unique_violation then null; end;
  assert not exists(select from gbp_window_pilots where client_id=c);
  -- Exercise the one-week bridge in a subtransaction. The original calendar
  -- still runs below, with no carryover from the shifted fixture.
  begin
    set local compass.delivery_today='2026-12-26';
    insert into client_delivery_standards(client_id,standard_id,effective_month,source_ref)
      select c,id,date '2026-12-01','Test' from delivery_standards where version=1;
    insert into content_plan_items(client_id,brand_workspace_id,week_start,planned_date,standard_key,
      standard_month,standard_seq,deliverable,channel,purpose,topic)
      select c,id,w-7,w-5,'gbp_posts',date '2026-12-01',8,'gbp','google_business','service','Monthly placeholder'
      from client_brand_workspaces where client_id=c;
    select jsonb_agg(j||jsonb_build_object('day',(j->>'day')::date-7,'reuse_item',i.id,
      'url',replace(replace(j->>'url','gbp30_20270104','gbp30_20261228'),'_'||to_char((j->>'day')::date,'YYYYMMDD')||'_',
        '_'||to_char((j->>'day')::date-7,'YYYYMMDD')||'_')) order by j->>'day',(j->>'hour')::int)
      into shifted from jsonb_array_elements(rows_in) j
      join client_brand_workspaces b on b.slug=j->>'slug' and b.client_id=c
      left join content_plan_items i on i.brand_workspace_id=b.id and i.planned_date=(j->>'day')::date-7;
    begin
      perform reserve_gbp_windows(c,acc,w-7,owner_id,'Local only',shifted #- '{6,reuse_item}');
      raise exception 'Missing authorization accepted';
    exception when others then if sqlerrm not like 'Reconcile existing%' then raise; end if; end;
    begin
      update content_plan_items set target_url='https://example.test/existing' where client_id=c;
      perform reserve_gbp_windows(c,acc,w-7,owner_id,'Local only',shifted);
      raise exception 'Claimed monthly slot accepted';
    exception when others then if sqlerrm not like 'Reconcile existing%' then raise; end if; end;
    assert reserve_gbp_windows(c,acc,w-7,owner_id,'Local only',shifted)=66;
    assert (select count(*)=66 from content_plan_items where client_id=c and channel='google_business');
    assert (select count(*)=3 from content_plan_items where client_id=c and standard_seq=8 and planned_date=w-5);
    assert (select count(*)=15 from content_plan_items where client_id=c and standard_week is null);
    assert client_weekly_first_week(c)=w;
    assert not exists(select from social_posts where client_id=c);
    raise exception 'Roll back successful bridge test' using errcode='Z1001';
  exception when sqlstate 'Z1001' then null; end;
  assert reserve_gbp_windows(c,acc,w,owner_id,'Local only',rows_in)=66;
  assert (select count(*)=3 from (select z.brand from gbp_window_slots z where client_id=c group by z.brand having count(*)=22) b);
  assert (select count(*)=66 from gbp_window_slots where client_id=c and gbp_slot_capacity_problem(item,acc) is not null);
  update gbp_window_pilots set enabled=true where client_id=c;
  assert (select count(*)=66 from gbp_window_slots where client_id=c and gbp_slot_capacity_problem(item,acc) is null);
  assert (select count(*)=22 from (select local_day from gbp_window_slots where client_id=c group by local_day having
    array_agg(extract(hour from due at time zone 'America/Chicago')::int order by due)=array[8,12,16]) d);
  perform plan_delivery_week(c,w);
  assert (select count(*)=15 from content_plan_items where client_id=c and standard_week=w and standard_key='gbp_posts');
  assert not exists(select from social_posts where client_id=c);
  update client_authority_packages set paused_at=now() where client_id=c;
  assert (select count(*)=66 from gbp_window_slots where client_id=c and gbp_slot_capacity_problem(item,acc) is not null);
end $$;
rollback;
\echo 66 pilot reservations, dormant gates, duplicate, pause, window and rerun checks passed
