-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('create_weekly_blog_tasks()','e98f6c2fed68bfa6302507e04a0d3809'),
  ('plan_delivery_months()','173eab9a27fc684ecf99b3a4fd63c5b8'),
  ('plan_delivery_weeks()','22d58538cc25a20b7d09c1a404d7e629'),
  ('queue_delivery_week_drafts(uuid,date)','e3f4480f049f988145b983be2506903a'),
  ('queue_page_refresh_slots(date)','b837f93f0f7a0f9273f13f88f2b59406')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
CREATE OR REPLACE FUNCTION public.create_weekly_blog_tasks()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare horizon date; c record; u record; site record; made int:=0; existing int; slots int; n int; opened int; social int; core_ok boolean;
  week date:=delivery_week_start(delivery_today());
begin
  for c in select cl.id, cl.status from clients cl where cl.status in ('active','launching')
      and ((client_delivery_standard(cl.id, week)).id is not null or (client_delivery_standard(cl.id, week+6)).id is not null)
      order by cl.id loop
    perform pg_advisory_xact_lock(hashtextextended('blog:'||c.id::text,0));
    perform plan_delivery_month(c.id, week);
    -- weekly_delivery_v1 (20261030180000): a weekly client's next week is planned and queued now.
    horizon := case when client_weekly_first_week(c.id) <= week + 7 then week + 13 else week + 6 end;
    if horizon > week + 6 then perform plan_delivery_week(c.id, week + 7); end if;
    if date_trunc('month', week+6) <> date_trunc('month', week) then perform plan_delivery_month(c.id, week+6); end if;
    opened := 0;
    -- Per site program: each brand site of a multi-brand client, else the client.
    for site in select w.id, w.name, w.status = 'approved' as brand_ok from client_brand_workspaces w where w.client_id = c.id
                union all
                select null::uuid, null::text, exists (select 1 from brand_boards b where b.client_id = c.id and b.status = 'approved')
                where not exists (select 1 from client_brand_workspaces w where w.client_id = c.id) loop
      core_ok := exists (select 1 from core_keyword_lists l where l.client_id = c.id and l.status = 'approved'
                          and l.brand_workspace_id is not distinct from site.id);
      if c.status <> 'active' and not site.brand_ok then
        insert into delivery_queue_log (client_id, deliverable, decision, reason)
        values (c.id, 'blog_posts', 'skipped', left(coalesce('Launching client without an approved brand site: ' || site.name || '.',
                                                             'Launching client without an approved brand board or brand site.'), 300));
      elsif not core_ok then
        insert into delivery_queue_log (client_id, deliverable, decision, reason)
        values (c.id, 'blog_posts', 'skipped', left('No approved core keyword list' || coalesce(' for ' || site.name, '') || '.', 300));
      else
        opened := opened + queue_standard_blog_tasks_site(c.id, site.id, case when c.status = 'active' then null else week end, horizon);
      end if;
    end loop;
    social := queue_standard_social_tasks(c.id, horizon);
    made := made + opened + social;
    if opened + social > 0 then
      perform fire_foundation_worker(c.id,'Weekly drafts: fill this week''s standard blog, Facebook and Business Profile slots from the core keywords and stop for team review');
    end if;
  end loop;

  for c in select cl.id,cl.name from clients cl where cl.status='active'
      and (client_delivery_standard(cl.id, week)).id is null and (client_delivery_standard(cl.id, week+6)).id is null
      order by cl.id loop
    perform pg_advisory_xact_lock(hashtextextended('blog:'||c.id::text,0));
    select count(*) into existing from tasks where client_id=c.id and key='blog_post'
      and (created_at at time zone 'America/Chicago')::date>=week
      and (created_at at time zone 'America/Chicago')::date<week+7;
    if existing>=2 then continue; end if;
    begin
      select allocation,used,remaining into u from client_quota_usage(c.id) where service_key='blog_posts';
    exception when others then
      insert into automation_entitlement_log(client_id,automation,service_key,decision,reason)
        values(c.id,'weekly_blog_post','blog_posts','skipped','entitlements_unavailable');
      continue;
    end;
    if u is null then
      insert into automation_entitlement_log(client_id,automation,service_key,decision,reason)
        values(c.id,'weekly_blog_post','blog_posts','skipped','entitlements_unavailable');
      continue;
    end if;
    slots:=least(2-existing,u.remaining);
    if u.allocation=0 or slots<=0 then
      insert into automation_entitlement_log(client_id,automation,service_key,decision,reason,allocation,used)
        values(c.id,'weekly_blog_post','blog_posts','skipped',case when u.allocation=0 then 'not_in_agreement' else 'allocation_used' end,u.allocation,u.used);
      continue;
    end if;
    for n in 1..slots loop
      insert into tasks(client_id,title,owner,status,playbook_step,autonomy_level,key,due_date)
        values(c.id,'Blog slot '||(existing+n)||': governed keyword, sourced article, team review',
          'CLAUDE','open','PB7','run_flag','blog_post',week+2+2*(existing+n-1));
      insert into automation_entitlement_log(client_id,automation,service_key,decision,reason,allocation,used)
        values(c.id,'weekly_blog_post','blog_posts','created','within_allocation',u.allocation,u.used+n);
      made:=made+1;
    end loop;
    perform fire_foundation_worker(c.id,'Weekly blog drafts: select active governed keywords and stop for team review');
  end loop;
  return made;
end $function$;
CREATE OR REPLACE FUNCTION public.plan_delivery_months()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare c record; made int := 0;
begin
  for c in select cl.id from clients cl where cl.status in ('active', 'launching')
      and (client_delivery_standard(cl.id, (now() at time zone 'America/Chicago')::date)).id is not null loop
    made := made + plan_delivery_month(c.id);
  end loop;
  return made;
end $function$;
CREATE OR REPLACE FUNCTION public.plan_delivery_weeks()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare c record; made int := 0; w date := delivery_week_start(delivery_today());
begin
  for c in select cl.id from clients cl where cl.status in ('active', 'launching')
      and client_weekly_first_week(cl.id) <= w + 7 order by cl.id loop
    made := made + plan_delivery_week(c.id, w) + plan_delivery_week(c.id, w + 7);
    if client_weekly_first_week(c.id) <= w then
      perform queue_delivery_week_drafts(c.id, w + 6);
    end if;
  end loop;
  return made;
end $function$;
CREATE OR REPLACE FUNCTION public.queue_delivery_week_drafts(p_client_id uuid, p_through date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  c record; site record; core_ok boolean; opened int := 0; social int;
  week date := delivery_week_start(delivery_today());
begin
  select cl.id, cl.status into c from clients cl where cl.id = p_client_id and cl.status in ('active', 'launching');
  if c.id is null or client_weekly_first_week(p_client_id) is null or p_through is null then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('blog:' || p_client_id::text, 0));
  for site in select w.id, w.name, w.status = 'approved' as brand_ok from client_brand_workspaces w where w.client_id = c.id
              union all
              select null::uuid, null::text, exists (select 1 from brand_boards b where b.client_id = c.id and b.status = 'approved')
              where not exists (select 1 from client_brand_workspaces w where w.client_id = c.id) loop
    core_ok := exists (select 1 from core_keyword_lists l where l.client_id = c.id and l.status = 'approved'
                        and l.brand_workspace_id is not distinct from site.id);
    if c.status <> 'active' and not site.brand_ok then
      insert into delivery_queue_log (client_id, deliverable, decision, reason)
      values (c.id, 'blog_posts', 'skipped', left(coalesce('Launching client without an approved brand site: ' || site.name || '.',
                                                           'Launching client without an approved brand board or brand site.'), 300));
    elsif not core_ok then
      insert into delivery_queue_log (client_id, deliverable, decision, reason)
      values (c.id, 'blog_posts', 'skipped', left('No approved core keyword list' || coalesce(' for ' || site.name, '') || '.', 300));
    else
      opened := opened + queue_standard_blog_tasks_site(c.id, site.id, case when c.status = 'active' then null else week end, p_through);
    end if;
  end loop;
  social := queue_standard_social_tasks(c.id, p_through);
  if opened + social > 0 then
    perform fire_foundation_worker(c.id, 'Weekly drafts: fill the standard blog, Facebook and Business Profile slots through '
                                          || to_char(p_through, 'Mon FMDD') || ' from the core keywords and stop for team review');
  end if;
  return opened + social;
end $function$;
CREATE OR REPLACE FUNCTION public.queue_page_refresh_slots(p_month date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_month date := date_trunc('month', coalesce(p_month, delivery_today()))::date;
  s record; v_site uuid; v_sites int; opened int := 0; fired uuid[] := '{}'; v_task uuid; v_su uuid;
begin
  for s in
    select p.id, p.client_id, p.brand_workspace_id, p.planned_date, c.name as client_name, c.status::text as client_status,
           w.blog_site_id, w.name as workspace_name
      from content_plan_items p
      join clients c on c.id = p.client_id
      left join client_brand_workspaces w on w.id = p.brand_workspace_id
     where p.deliverable = 'web_page' and p.standard_key = 'page_refreshes' and p.standard_month = v_month
       and p.retired_at is null
     order by c.name, p.planned_date, p.id
  loop
    perform pg_advisory_xact_lock(hashtextextended('page_refresh:' || s.id::text, 0));
    if exists (select 1 from content_plan_items x where x.id = s.id
                 and (x.hold is not null or x.content_post_id is not null or x.social_post_id is not null or x.output_url is not null)) then
      continue;  -- held or already delivered: nothing to queue, nothing to log
    end if;
    if s.client_status not in ('active', 'launching') then
      continue;
    end if;
    if exists (select 1 from tasks t where t.key = 'page_refresh' and t.client_id = s.client_id
                 and t.notes like '%plan_item:' || s.id::text || '%') then
      insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason)
      values (s.client_id, s.id, 'page_refreshes', 'skipped', 'Already queued.');
      continue;
    end if;
    -- The site: the brand site's, else the client's only one.
    v_site := s.blog_site_id;
    if v_site is null and s.brand_workspace_id is null then
      select count(*), (array_agg(st.id))[1] into v_sites, v_site from sites st where st.client_id = s.client_id;
      if v_sites <> 1 then v_site := null; end if;
    end if;
    if v_site is null then
      insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason)
      values (s.client_id, s.id, 'page_refreshes', 'skipped',
              case when coalesce(v_sites, 0) = 0 and s.brand_workspace_id is null then 'No sites row; left for Tom.'
                   else 'Website not identified for this slot (several sites, or a brand site without a blog site); left for Tom.' end);
      continue;
    end if;
    if not exists (select 1 from core_keyword_lists l where l.client_id = s.client_id and l.status = 'approved'
                     and l.brand_workspace_id is not distinct from s.brand_workspace_id) then
      insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason)
      values (s.client_id, s.id, 'page_refreshes', 'skipped',
              left('No approved core keyword list' || coalesce(' for ' || s.workspace_name, '') || '.', 300));
      continue;
    end if;
    -- The monthly Reporting run covers this client's refresh: re-fire it, do not duplicate it.
    select t.id into v_su from tasks t join monthly_cycles mc on mc.id = t.monthly_cycle_id
     where t.key = 'site_updates' and t.client_id = s.client_id and t.status in ('open', 'in_progress', 'blocked')
       and date_trunc('month', mc.period)::date = v_month
     limit 1;
    if v_su is not null then
      update tasks set status = 'open',
             notes = coalesce(notes, '') || E'\nqueue_page_refresh_slots ' || to_char(delivery_today(), 'YYYY-MM-DD')
                     || ': refresh slot plan_item:' || s.id || ' is this run''s refresh; reopened (gates now pass: site, approved core list).'
       where id = v_su and status = 'blocked';
      -- Re-fire only a run that was just reopened or has sat untouched for
      -- six days; a run working (or already answered this week) is left alone.
      if found or exists (select 1 from tasks t where t.id = v_su and t.updated_at < now() - interval '6 days') then
        insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason, task_id)
        values (s.client_id, s.id, 'page_refreshes', 'queued', 'Covered by this month''s site_updates task; re-fired.', v_su);
        if not s.client_id = any (fired) then fired := fired || s.client_id; end if;
      end if;
      continue;
    end if;
    insert into tasks (client_id, key, owner, title, status, playbook_step, autonomy_level, due_date, notes)
    values (s.client_id, 'page_refresh', 'CLAUDE',
            left('Webpage refresh for ' || coalesce(s.workspace_name, s.client_name)
                 || ': improve one existing page on a core keyword, prepared for review', 200),
            'open', 'PB7', 'run_flag', s.planned_date,
            'plan_item:' || s.id || ' site:' || v_site || ' month:' || to_char(v_month, 'YYYY-MM')
            || ' (page refresh, delivery standard). Refresh ONE existing page of this site on a keyword of the approved core list'
            || ' (worker skill: "Webpage refresh slot"). Prepare it as a pull request or a proposed document for review;'
            || ' never push, never add a page, never rebuild the site.')
    returning id into v_task;
    insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason, task_id)
    values (s.client_id, s.id, 'page_refreshes', 'queued', 'Ready (approved core list, site known).', v_task);
    opened := opened + 1;
    if not s.client_id = any (fired) then fired := fired || s.client_id; end if;
  end loop;
  for v_task in select unnest(fired) loop
    perform fire_foundation_worker(v_task,
      'Webpage refresh: prepare this month''s refresh slot for review (one existing page, core keyword; never a push)');
  end loop;
  return opened;
end;
$function$;
