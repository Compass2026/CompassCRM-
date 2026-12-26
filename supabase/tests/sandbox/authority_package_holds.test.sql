-- Only fictional accounts. No network or provider calls.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
  paused uuid := gen_random_uuid();
  live uuid := gen_random_uuid();
  first_day date := delivery_next_monday(delivery_today());
  d date := date_trunc('month',delivery_today())::date;
  draft uuid:=gen_random_uuid(); slot uuid:=gen_random_uuid(); x uuid; cmd text; t uuid; task_count int;
begin
  insert into clients(id,name,status,service_scope)
    values(paused,'Fictional pending program','launching','full'),
          (live,'Fictional weekly program','launching','full');
  update client_authority_packages set paused_at=now() where client_id=paused;
  foreach x in array array[paused,live] loop
    insert into client_delivery_standards(client_id,standard_id,effective_month,source_ref)
      select x,id,d,'Local fixture' from delivery_standards where version=1;
  end loop;
  insert into tasks(client_id,owner,title,key,status) values(paused,'TOM','Sandbox request','blog_post','open') returning id into t;
  select count(*) into task_count from tasks where client_id=paused;
  assert not authority_new_work(paused);
  assert plan_delivery_month(paused,d)=0;
  perform fire_foundation_worker(paused,'Test paused Foundation');
  assert not exists(select from worker_fires where client_id=paused);
  assert queue_standard_blog_tasks(paused,d)=0;
  assert queue_standard_blog_tasks_site(paused,null,d,d)=0;
  assert queue_standard_social_tasks(paused,d)=0;
  assert authority_queue_social(paused,d)=0;
  set local session_replication_role=replica;
  insert into content_plan_items(id,client_id,week_start,deliverable,purpose,topic,planned_date)
    values(slot,paused,delivery_week_start(d),'blog','educational','Existing item',d);
  insert into content_drafts(id,client_id,deliverable,topic,status,plan_item_id)
    values(draft,paused,'blog','Preexisting request','requested',slot);
  set local session_replication_role=origin;
  set local role postgres;
  foreach cmd in array array[
    format('select authority_draft_claim(%L,%L)',t,'test'),
    format('select content_draft_claim(%L,%L)',draft,'test'),
    format('select content_draft_request(%L)',slot),
    format('select content_draft_write(%L)',jsonb_build_object('draft_id',draft)),
    format('select content_draft_write_with_hero(%L)',jsonb_build_object('draft_id',draft)),
    format('select authority_draft_start(%L)',t),
    format('select social_slot_claim(%L,%L)',t,'worker-routine:'||gen_random_uuid()),
    format('select content_draft_open_weekly(%L)',jsonb_build_object('task_id',t)),
    format('select drafter_write(%L)',jsonb_build_object('client_id',paused))
  ] loop
    begin
      execute cmd;
      raise exception 'Did not block %',cmd;
    exception when raise_exception then
      if sqlerrm not like 'New work blocked%' then raise;end if;
    end;
  end loop;
  reset role;
  assert (select count(*)=1 and bool_and(status='requested') from content_drafts where client_id=paused);
  set local session_replication_role=replica;
  delete from content_drafts where id=draft;
  delete from content_plan_items where id=slot;
  set local session_replication_role=origin;
  assert not exists(select from content_drafts where client_id=paused);
  assert not exists(select from social_posts where client_id=paused);
  assert (select count(*) from tasks where client_id=paused)=task_count;
  -- A paused monthly account must not be filled by either automatic job.
  perform plan_delivery_months();
  perform create_weekly_blog_tasks();
  assert not exists(select from content_plan_items where client_id=paused);
  assert not exists(select from delivery_queue_log where client_id=paused);
  assert not authority_service_in_scope(paused);
  -- A pre-existing weekly adoption cannot bypass the hold.
  foreach x in array array[paused,live] loop
    insert into client_weekly_delivery_standards(client_id,standard_id,start_date,source_ref)
      select x,id,first_day,'Local fixture' from delivery_standards where version=2;
  end loop;
  assert plan_delivery_week(paused,first_day)=0;
  perform plan_delivery_weeks();
  assert queue_delivery_week_drafts(paused,first_day+6)=0;
  assert not exists(select from content_plan_items where client_id=paused);
  assert not exists(select from delivery_queue_log where client_id=paused);
  assert exists(select from content_plan_items where client_id=live and standard_week=first_day);
  insert into content_plan_items(client_id,week_start,deliverable,purpose,topic,planned_date,standard_key,standard_month,standard_seq)
    values(paused,delivery_week_start(d),'web_page','service','Existing page slot',d,'page_refreshes',d,1);
  perform queue_page_refresh_slots(d);
  assert not exists(select from delivery_queue_log where client_id=paused);
  assert (select count(*)=1 and bool_and(hold is null and retired_at is null) from content_plan_items where client_id=paused);
  update client_authority_packages set paused_at=null where client_id=paused;
  perform plan_delivery_weeks();
  assert exists(select from content_plan_items where client_id=paused and standard_week=first_day);
end $$;
rollback;
\echo Package holds respected by monthly, weekly, drafting and refresh jobs
