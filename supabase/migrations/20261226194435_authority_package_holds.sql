-- Older production jobs also run for launching clients. A package pause
-- must prevent new plans and drafts without changing status or existing work.
-- Only filter the existing definer jobs. Keep their grants, clocks and queues.
set local lock_timeout = '3s';
do $pause$
declare
  edit record;
  ddl text;
  pred text;
begin
  for edit in select * from (values
    ('public.plan_delivery_months()', 'cl.id', 'and (client_delivery_standard(cl.id, (now()'),
    ('public.plan_delivery_weeks()', 'cl.id', 'and client_weekly_first_week(cl.id) <= w + 7'),
    ('public.create_weekly_blog_tasks()', 'cl.id', 'and ((client_delivery_standard(cl.id, week)).id is not null'),
    ('public.create_weekly_blog_tasks()', 'cl.id', 'and (client_delivery_standard(cl.id, week)).id is null'),
    ('public.queue_delivery_week_drafts(uuid,date)', 'cl.id', 'and cl.status in (''active'', ''launching'')'),
    ('public.queue_page_refresh_slots(date)', 'p.client_id', 'and p.standard_month = v_month')
  ) as x(signature,client_expr,anchor) loop
    select pg_get_functiondef(p.oid) into strict ddl
      from pg_proc p where p.oid=edit.signature::regprocedure and p.prosecdef;
    pred := format('and not exists (select 1 from public.client_authority_packages ap where ap.client_id = %s and ap.paused_at is not null)', edit.client_expr);
    if cardinality(string_to_array(ddl,edit.anchor)) <> 2
       or strpos(ddl, pred || chr(10) || '      ' || edit.anchor) > 0 then
      raise exception 'Inspect % before applying the package pause',edit.signature;
    end if;
    execute replace(ddl,edit.anchor,pred || chr(10) || '      ' || edit.anchor);
  end loop;
end $pause$;
