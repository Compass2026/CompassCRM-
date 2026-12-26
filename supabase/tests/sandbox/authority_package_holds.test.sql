-- Only fictional accounts. No network or provider calls.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
  paused uuid := gen_random_uuid();
  live uuid := gen_random_uuid();
  first_day date := delivery_next_monday(delivery_today());
  d date := date_trunc('month',delivery_today())::date;
  x uuid;
begin
  insert into clients(id,name,status,service_scope)
    values(paused,'Fictional pending program','launching','full'),
          (live,'Fictional weekly program','launching','full');
  update client_authority_packages set paused_at=now() where client_id=paused;
  foreach x in array array[paused,live] loop
    insert into client_delivery_standards(client_id,standard_id,effective_month,source_ref)
      select x,id,d,'Local fixture' from delivery_standards where version=1;
  end loop;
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
