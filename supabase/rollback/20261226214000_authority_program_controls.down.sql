-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_admin(uuid,text,text,jsonb)','9078a6b1612b07ae9cfffc98b85fc01d'),
  ('authority_draft_claim(uuid,text)','bbd9cdf0098e8c81a2b76bf35fb9b1d6'),
  ('authority_eligible(uuid)','389ed2eca3f89d821d45218aeb5d1497'),
  ('authority_limit(uuid,text)','903762ff9a04689c490819c0ebad275e'),
  ('authority_new_work(uuid)','483a0ec373ba23d3a27013186428981c'),
  ('authority_program_issue(uuid,uuid,text,uuid,boolean)','a292814b93a5a20a8fcc6ce9b7588182'),
  ('authority_program_pin(uuid,uuid,text,uuid)','8ed676dc717790229fe4f2f0aef88451'),
  ('authority_queue_social(uuid,date)','fa4a2b2d335863d4403e9176a1c7d19d'),
  ('content_draft_claim(uuid,text)','26848911202b8243b044d3aed544b49c'),
  ('queue_standard_blog_tasks(uuid,date)','7d168709086c523cd10c8ebc5b140363'),
  ('queue_standard_blog_tasks_site(uuid,uuid,date,date)','9469bddfb175124ff271959b74c4edd1'),
  ('queue_standard_social_tasks(uuid,date)','62d5fbac6bce449ece4cb1fc6895d394')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
do $guard$ begin if exists(select from authority_package_history) or exists(select from authority_program_checks) or exists(select from authority_rollout where enabled) or exists(select from client_authority_packages where standard_code<>'standard' or stopped_at is not null or resume_week is not null) then raise exception 'In use. Preserve records and reconcile manually.'; end if; end $guard$;
CREATE OR REPLACE FUNCTION public.authority_draft_claim(p_task_id uuid, p_claimant text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  t tasks;
  v_who text := nullif(btrim(coalesce(p_claimant, '')), '');
begin
  if v_who is null or length(v_who) > 80 then
    raise exception 'A claim names its claimant (a short label)' using errcode = '22023';
  end if;
  select * into t from tasks where id = p_task_id for update;
  if t.id is null or t.key not like 'authority\_draft:%' then
    raise exception 'No such Draft with AI request' using errcode = 'P0002';
  end if;
  if t.status not in ('open', 'in_progress') then
    return jsonb_build_object('claimed', false, 'reason', 'request_not_open', 'task_status', t.status, 'task_id', t.id);
  end if;
  if t.claimed_by is not null and t.claimed_by <> v_who and t.claimed_at > now() - interval '1 hour' then
    return jsonb_build_object('claimed', false, 'reason', 'claimed_by_other', 'task_id', t.id,
                              'claimed_by', t.claimed_by, 'claimed_at', t.claimed_at, 'expires_at', t.claimed_at + interval '1 hour');
  end if;
  perform set_config('compass.task_claim', 'on', true);
  update tasks set claimed_by = v_who, claimed_at = now(),
         status = case when status = 'open' then 'in_progress' else status end
   where id = t.id
  returning * into t;
  perform set_config('compass.task_claim', '', true);
  return jsonb_build_object('claimed', true, 'task_id', t.id, 'claimed_by', t.claimed_by, 'claimed_at', t.claimed_at,
                            'expires_at', t.claimed_at + interval '1 hour');
end $function$;
CREATE OR REPLACE FUNCTION public.authority_eligible(cid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select exists(select 1 from clients c cross join authority_rollout r where c.id=cid
   and r.enabled and (r.all_eligible or cid=any(r.pilot_clients)) and not (cid=any(r.excluded_clients))
   and c.status in ('active','launching') and c.service_scope='full'
   and not exists(select from content_delegation_exclusions x where x.client_id=c.id and x.removed_at is null
      and (x.channel is null or x.channel in ('facebook','google_business')))
   and public.authority_service_in_scope(c.id)
   and (select count(distinct a.platform) from social_accounts a where a.client_id=c.id and a.publish_enabled
      and a.publish_provider='zernio' and a.publish_verified_at is not null and a.publish_health->>'status'='healthy'
      and a.platform in ('facebook','google_business'))=2
   and exists(select from publisher_client_transports t where t.client_id=c.id and t.gbp_transport='zernio')
   and exists(select from core_keyword_lists k where k.client_id=c.id and k.status='approved')
   and (case when exists(select from client_brand_workspaces w where w.client_id=c.id) then
     not exists(select from client_brand_workspaces w where w.client_id=c.id and
       (w.status<>'approved' or w.facebook_account_id is null or not exists
         (select from core_keyword_lists k where k.client_id=c.id and k.brand_workspace_id=w.id and k.status='approved')))
     else exists(select from brand_boards b where b.client_id=c.id and b.status='approved') end))
$function$;
CREATE OR REPLACE FUNCTION public.authority_new_work(cid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 select exists(select from public.client_authority_packages p join public.clients c on c.id=p.client_id
 where p.client_id=cid and p.paused_at is null and c.service_scope='full'
 and not exists(select from public.authority_work_exclusions e where e.client_id=cid))
$function$;
CREATE OR REPLACE FUNCTION public.authority_queue_social(p_client_id uuid, p_through date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  s record; made int := 0; v_task uuid; unit text;
  week date := delivery_week_start(delivery_today());
begin
  perform pg_advisory_xact_lock(hashtextextended('social:' || p_client_id::text, 0));
  for s in select r.* from social_slot_readiness(p_client_id, delivery_today(), p_through) r
    join content_plan_items i on i.id=r.plan_item_id where i.authority_format is not null
    and i.retired_at is null and i.hold is null and r.task_id is null loop

    if exists(select from content_plan_items i where i.id=s.plan_item_id and i.authority_format is not null)
      and (not authority_eligible(p_client_id) or exists(select from social_posts p
        where p.client_id=p_client_id and p.social_account_id=s.social_account_id
          and p.publish_status in ('scheduled','publishing','published')
          and (coalesce(p.published_at,p.scheduled_at) at time zone 'America/Chicago')::date=s.planned_date))
    then continue; end if;
    if s.task_id is not null or not s.ready then
      insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason, task_id)
      values (p_client_id, s.plan_item_id, s.deliverable, 'skipped',
              case when s.task_id is not null then 'Already queued.' else s.reason end, s.task_id);
      continue;
    end if;
    v_task := null;
    select coalesce(w.name, c.name) into unit from clients c left join client_brand_workspaces w on w.id = s.brand_workspace_id
     where c.id = p_client_id;
    insert into tasks (client_id, title, owner, status, playbook_step, autonomy_level, key, due_date, notes)
    values (p_client_id,
      left(case s.deliverable when 'facebook_posts' then 'Facebook post' else 'Business Profile post' end
           || ' for ' || unit || ': core keyword, brand voice, team review', 200),
      'CLAUDE', 'open', 'PB7', 'run_flag', 'social_slot:' || s.plan_item_id::text, s.planned_date,
      'plan_item:' || s.plan_item_id || ' channel:' || s.channel || ' account:' || s.social_account_id
        || ' core_list:' || s.core_list_id || ' v' || s.core_list_version
        || coalesce((select ' V3 ' || i.authority_format || ' at 10:00 America/Chicago. '
      || case i.authority_format
       when 'reel' then 'Prepare a vertical Reel (aim for 15 to 30 seconds, allow approved 3 to 60 second edits) with a hook, brand motion, cleared sound and CTA. Leave still assets empty and set no_image_reason to Reel pending upload.'
       when 'gbp_still' then 'Use a local keyword, verified location, service CTA and one JPEG or PNG.'
       else 'Use a campaign-led Facebook caption, CTA and one still.' end
      || ' Coordinate the weekly campaign across channels. Prefer approved client photos. Never imply editorial imagery is client work. Stop for review.'
      from content_plan_items i where i.id=s.plan_item_id and i.authority_format is not null),'')
      || ' Draft one post for ' || unit
        || ' on a keyword of the approved core list (or its named long-tail child) through post-drafter and link it with social_slot_link.'
        || case when s.shared_same_day > 0
             then ' This Business Profile location has ' || s.shared_same_day || ' other open slot(s) on the same day: choose a different service and topic.'
             else '' end)
    on conflict (key) where key like 'social\_slot:%' do nothing
    returning id into v_task;
    if v_task is null then
      insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason)
      values (p_client_id, s.plan_item_id, s.deliverable, 'skipped', 'Already queued.');
      continue;
    end if;
    insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason, task_id)
    values (p_client_id, s.plan_item_id, s.deliverable, 'queued', 'Ready (core list v' || s.core_list_version || ').', v_task);
    made := made + 1;
  end loop;
  return made;
end $function$;
CREATE OR REPLACE FUNCTION public.content_draft_claim(p_draft_id uuid, p_claimant text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  d content_drafts;
  t tasks;
  v_who text := nullif(btrim(coalesce(p_claimant, '')), '');
begin
  if v_who is null or length(v_who) > 80 then
    raise exception 'A claim names its claimant (a short label)' using errcode = '22023';
  end if;
  select * into d from content_drafts where id = p_draft_id for update;
  if d.id is null then raise exception 'No such draft' using errcode = 'P0002'; end if;
  select * into t from tasks where id = coalesce(d.request_task_id, d.source_task_id) for update;
  if t.id is null then raise exception 'This draft has no task to claim' using errcode = 'P0002'; end if;
  if d.status not in ('requested', 'draft', 'rejected') or t.status = 'done' then
    return jsonb_build_object('claimed', false, 'reason', 'draft_not_open', 'draft_status', d.status, 'task_id', t.id);
  end if;
  if t.claimed_by is not null and t.claimed_by <> v_who and t.claimed_at > now() - interval '1 hour' then
    return jsonb_build_object('claimed', false, 'reason', 'claimed_by_other', 'task_id', t.id,
                              'claimed_by', t.claimed_by, 'claimed_at', t.claimed_at, 'expires_at', t.claimed_at + interval '1 hour');
  end if;
  perform set_config('compass.task_claim', 'on', true);
  update tasks set claimed_by = v_who, claimed_at = now(),
         status = case when status = 'open' then 'in_progress' else status end
   where id = t.id
  returning * into t;
  perform set_config('compass.task_claim', '', true);
  return jsonb_build_object('claimed', true, 'task_id', t.id, 'claimed_by', t.claimed_by, 'claimed_at', t.claimed_at,
                            'expires_at', t.claimed_at + interval '1 hour');
end $function$;
CREATE OR REPLACE FUNCTION public.queue_standard_blog_tasks(p_client_id uuid, p_through date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s record; made int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('blog:'||p_client_id::text,0));
  for s in select i.id, i.planned_date, coalesce(w.name, 'the client') as unit
    from content_plan_items i left join client_brand_workspaces w on w.id = i.brand_workspace_id
    where i.client_id = p_client_id and i.standard_key = 'blog_posts' and i.planned_date <= p_through
      and i.content_post_id is null and i.hold is null
      and not exists (select 1 from content_drafts d where d.plan_item_id = i.id and d.status <> 'superseded')
      and not exists (select 1 from tasks t where t.client_id = p_client_id and t.key = 'blog_post' and t.notes like '%plan_item:' || i.id::text || '%')
    order by i.planned_date, i.id loop
    insert into tasks(client_id,title,owner,status,playbook_step,autonomy_level,key,due_date,notes)
      values(p_client_id, left('Blog slot for '||s.unit||': governed keyword, sourced article, team review',200),
        'CLAUDE','open','PB7','run_flag','blog_post',s.planned_date,
        'plan_item:'||s.id||' (monthly delivery standard). Choose a keyword and service of '||s.unit||'.');
    made := made + 1;
  end loop;
  return made;
end $function$;
CREATE OR REPLACE FUNCTION public.queue_standard_blog_tasks_site(p_client_id uuid, p_site uuid, p_from date, p_through date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s record; made int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('blog:'||p_client_id::text,0));
  for s in select i.id, i.planned_date, coalesce(w.name, 'the client') as unit
    from content_plan_items i left join client_brand_workspaces w on w.id = i.brand_workspace_id
    where i.client_id = p_client_id and i.standard_key = 'blog_posts'
      and i.brand_workspace_id is not distinct from p_site
      and (p_from is null or i.planned_date >= p_from) and i.planned_date <= p_through
      and i.content_post_id is null and i.hold is null
      and not exists (select 1 from content_drafts d where d.plan_item_id = i.id and d.status <> 'superseded')
      and not exists (select 1 from tasks t where t.client_id = p_client_id and t.key = 'blog_post' and t.notes like '%plan_item:' || i.id::text || '%')
    order by i.planned_date, i.id loop
    insert into tasks(client_id,title,owner,status,playbook_step,autonomy_level,key,due_date,notes)
      values(p_client_id, left('Blog slot for '||s.unit||': core keyword, sourced article, team review',200),
        'CLAUDE','open','PB7','run_flag','blog_post',s.planned_date,
        'plan_item:'||s.id||' (monthly delivery standard). Choose a keyword of '||s.unit||'''s approved core list and its service.');
    made := made + 1;
  end loop;
  return made;
end $function$;
CREATE OR REPLACE FUNCTION public.queue_standard_social_tasks(p_client_id uuid, p_through date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  s record; made int := 0; v_task uuid; unit text;
  week date := delivery_week_start(delivery_today());
begin
  perform pg_advisory_xact_lock(hashtextextended('social:' || p_client_id::text, 0));
  for s in select * from social_slot_readiness(p_client_id, week, p_through) loop

    if exists(select from content_plan_items i where i.id=s.plan_item_id and i.authority_format is not null)
      and (not authority_eligible(p_client_id) or exists(select from social_posts p
        where p.client_id=p_client_id and p.social_account_id=s.social_account_id
          and p.publish_status in ('scheduled','publishing','published')
          and (coalesce(p.published_at,p.scheduled_at) at time zone 'America/Chicago')::date=s.planned_date))
    then continue; end if;
    if s.task_id is not null or not s.ready then
      insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason, task_id)
      values (p_client_id, s.plan_item_id, s.deliverable, 'skipped',
              case when s.task_id is not null then 'Already queued.' else s.reason end, s.task_id);
      continue;
    end if;
    v_task := null;
    select coalesce(w.name, c.name) into unit from clients c left join client_brand_workspaces w on w.id = s.brand_workspace_id
     where c.id = p_client_id;
    insert into tasks (client_id, title, owner, status, playbook_step, autonomy_level, key, due_date, notes)
    values (p_client_id,
      left(case s.deliverable when 'facebook_posts' then 'Facebook post' else 'Business Profile post' end
           || ' for ' || unit || ': core keyword, brand voice, team review', 200),
      'CLAUDE', 'open', 'PB7', 'run_flag', 'social_slot:' || s.plan_item_id::text, s.planned_date,
      'plan_item:' || s.plan_item_id || ' channel:' || s.channel || ' account:' || s.social_account_id
        || ' core_list:' || s.core_list_id || ' v' || s.core_list_version
        || coalesce((select ' V3 ' || i.authority_format || ' at 10:00 America/Chicago. '
      || case i.authority_format
       when 'reel' then 'Prepare a vertical Reel (aim for 15 to 30 seconds, allow approved 3 to 60 second edits) with a hook, brand motion, cleared sound and CTA. Leave still assets empty and set no_image_reason to Reel pending upload.'
       when 'gbp_still' then 'Use a local keyword, verified location, service CTA and one JPEG or PNG.'
       else 'Use a campaign-led Facebook caption, CTA and one still.' end
      || ' Coordinate the weekly campaign across channels. Prefer approved client photos. Never imply editorial imagery is client work. Stop for review.'
      from content_plan_items i where i.id=s.plan_item_id and i.authority_format is not null),'')
      || ' Draft one post for ' || unit
        || ' on a keyword of the approved core list (or its named long-tail child) through post-drafter and link it with social_slot_link.'
        || case when s.shared_same_day > 0
             then ' This Business Profile location has ' || s.shared_same_day || ' other open slot(s) on the same day: choose a different service and topic.'
             else '' end)
    on conflict (key) where key like 'social\_slot:%' do nothing
    returning id into v_task;
    if v_task is null then
      insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason)
      values (p_client_id, s.plan_item_id, s.deliverable, 'skipped', 'Already queued.');
      continue;
    end if;
    insert into delivery_queue_log (client_id, plan_item_id, deliverable, decision, reason, task_id)
    values (p_client_id, s.plan_item_id, s.deliverable, 'queued', 'Ready (core list v' || s.core_list_version || ').', v_task);
    made := made + 1;
  end loop;
  return made;
end $function$;
drop function public.authority_admin(uuid,text,text,jsonb);
drop function public.authority_limit(uuid,text);
drop function public.authority_program_issue(uuid,uuid,text,uuid,boolean);
drop function public.authority_program_pin(uuid,uuid,text,uuid);
drop table authority_program_checks;
drop table authority_package_history;
alter table client_authority_packages drop column standard_code,drop column resume_week,drop column stopped_at;
drop table authority_standards;
