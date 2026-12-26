-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_draft_start(uuid)','4fcc98714e4600f5a569224c807020b2'),
  ('authority_new_work(uuid)','832b33514cd05bd98c7cfd870981f7b9'),
  ('authority_run_daily()','4257c90d31a59e15fd37c6720a34aeeb'),
  ('authority_scope_upgrade()','12cf09e732707903261ade1e3acf231b'),
  ('authority_service_in_scope(uuid)','f15711ae015a36e3c51637452320e0fe'),
  ('content_draft_open_weekly(jsonb)','e03aa806d389d3918c29f39f284c81eb'),
  ('content_draft_request(uuid,text,text)','ccb59953a544d29ec2cfaf8dc8eebf6f'),
  ('content_draft_write(jsonb)','3ed33ffec3be090af1b8602152297af7'),
  ('content_draft_write_with_hero(jsonb)','8835dff260d9908a5712e83a812570c5'),
  ('create_weekly_blog_tasks()','1574353133141d4735626da3af18d2f1'),
  ('delivery_week_report(uuid,date,date,date)','7ead409218cd75b82a60f54d14b30c32'),
  ('drafter_write(jsonb)','134c80ee241b4be79d1140d5c04ac06d'),
  ('fire_foundation_worker(uuid,text)','ed29f500dbc4579da6cd9919f00f59d7'),
  ('plan_delivery_month(uuid,date)','6c5b10385e13e70b8e94a482dfd576c0'),
  ('plan_delivery_months()','b4732b0fd2a7c918ca0ee6a7dc6acee7'),
  ('plan_delivery_week(uuid,date)','3d5f1fe4535d4e1c9ce981a3ba7bfef7'),
  ('plan_delivery_weeks()','910f571ca699279d787df7e1e9b80e6d'),
  ('queue_delivery_week_drafts(uuid,date)','acfd62ca2f93f4452f015e1b610c36b4'),
  ('queue_page_refresh_slots(date)','191378f62efb8ce7a1349f2e121c398f'),
  ('social_slot_claim(uuid,text)','fc35d7eacce327134f4404dfbd23990b')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
do $guard$ begin if exists(select from authority_work_exclusions) or exists(select from authority_rollout where enabled) then raise exception 'In use. Preserve records and reconcile manually.'; end if; end $guard$;
drop view authority_publisher_due;
drop trigger clients_zz_authority_upgrade on clients;
revoke select(client_id,paused_at) on client_authority_packages from service_role;
CREATE OR REPLACE FUNCTION public.authority_draft_start(p_task_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t tasks;
  o authority_opportunities;
  v_reason text;
  v_before bigint;
begin
  if not (post_caller_is_human() or authority_caller_is_service()) then
    raise exception 'Only a signed-in teammate starts a Draft with AI request' using errcode = '42501';
  end if;
  select * into t from tasks where id = p_task_id;
  if t.id is null or t.key not like 'authority\_draft:%' then
    raise exception 'No such Draft with AI request' using errcode = 'P0002';
  end if;
  if t.status not in ('open', 'in_progress') then
    return jsonb_build_object('task_id', t.id, 'fired', false, 'reason', format('the request is %s', t.status));
  end if;
  select * into o from authority_opportunities where id = substring(t.key from 17)::uuid and client_id = t.client_id;
  if o.id is null or not o.present then
    return jsonb_build_object('task_id', t.id, 'fired', false, 'reason', 'the analysis no longer reports the opportunity');
  end if;
  v_reason := format('Authority draft request %s', t.id);
  select count(*) into v_before from worker_fires where client_id = t.client_id and reason = v_reason;
  perform fire_foundation_worker(t.client_id, v_reason);
  return jsonb_build_object('task_id', t.id, 'reason', v_reason,
    'fired', (select count(*) from worker_fires where client_id = t.client_id and reason = v_reason) > v_before);
end $function$;
CREATE OR REPLACE FUNCTION public.authority_run_daily()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare cfg authority_rollout; today date:=delivery_today(); c record; w date; first_day date;
  opened integer:=0; gap date; n int; first_month date; previous int; err text;
begin
 select * into cfg from authority_rollout;
 if cfg.enabled is not true or not pg_try_advisory_xact_lock(hashtextextended('authority-v3-daily',0)) then return 0; end if;
 for c in select id,name from clients where status in ('active','launching') and service_scope='full'
     and (cfg.all_eligible or id=any(cfg.pilot_clients)) and not(id=any(cfg.excluded_clients)) order by id loop
  begin
   previous:=opened;
   if not authority_eligible(c.id) then
     perform authority_task(c.id,'onboarding','Verify Authority prerequisites for '||c.name,
       'Check service scope, exclusions, approved brand and Core 50, verified publishing accounts and GBP transport. No auto-enrollment.',today);
     continue;
   end if;
   select min(x.effective_week) into first_day from client_weekly_delivery_standards x
     join delivery_standards d on d.id=x.standard_id where x.client_id=c.id and d.version=3;
   if first_day is null then
     first_day:=delivery_next_monday(greatest(cfg.starts,today));
     if first_day>today+59 then continue; end if;
     -- Do not convert a calendar that has already been built.
     if exists(select from content_plan_items where client_id=c.id and planned_date>=first_day
       and standard_key in ('facebook_posts','gbp_posts') and retired_at is null)
       or exists(select from social_posts where client_id=c.id and scheduled_at >= (first_day::timestamp at time zone 'America/Chicago'))
       or exists(select from client_weekly_delivery_standards where client_id=c.id and effective_week>=first_day)
     then
       perform authority_task(c.id,'overlap','Reconcile existing calendar for '||c.name,
         'Future items overlap the V3 start. Check external queues and choose a clear Monday. Existing items preserved.',today);
       continue;
     end if;
     first_month:=date_trunc('month',first_day)::date;
     if not exists(select from client_delivery_standards where client_id=c.id and effective_month<=first_month) then
       insert into client_delivery_standards(client_id,standard_id,effective_month,source_ref)
         select c.id,id,first_month,'Authority V3 monthly page refresh prerequisite' from delivery_standards where version=1;
     end if;
     insert into client_weekly_delivery_standards(client_id,standard_id,start_date,source_ref)
       select c.id,id,first_day,'Authority V3 rollout, verified service and account prerequisites' from delivery_standards where version=3;
   end if;
   if first_day>today+59 then continue; end if;
   w:=greatest(first_day,delivery_week_start(today));
   if (client_weekly_delivery_standard(c.id,w)).version is distinct from 3 then continue; end if;
   while w<=today+59 loop
     exit when (client_weekly_delivery_standard(c.id,w)).version is distinct from 3;
     opened:=opened+plan_delivery_week(c.id,w);
     w:=w+7;
   end loop;
   if opened>previous then
     perform authority_task(c.id,'campaign:'||delivery_week_start(today+59),
       'Plan the upcoming campaign for '||c.name,
       'Choose a campaign from the approved core list, owner pages and prior results. Confirm services, markets, usable photos, Reel footage and CTA. Set the channel briefs in Planner for the week of '||delivery_week_start(today+59)||'.',today);
   end if;
   -- Keep the monthly refresh on the existing monthly planning job.
   if first_day<=today+45 then
     n:=authority_queue_social(c.id,least(today+45,w-1));
     if n>0 then perform fire_foundation_worker(c.id,'Fill the V3 social slots through '||least(today+45,w-1)||' and stop at review.'); end if;
   end if;
   if first_day<=today+30 then
     if exists(select from content_plan_items i left join social_posts p on p.id=i.social_post_id
       where i.client_id=c.id and i.authority_format is not null and i.retired_at is null
         and i.planned_date between today and today+30 and (p.id is null or p.review_status<>'approved')
         and not exists(select from authority_quality q where q.post_id=p.id and q.score>=85
           and q.fingerprint=authority_pin(i,p))) then
       perform authority_task(c.id,'qa','Check upcoming creative for '||c.name,
         'Verify the final media, content, destination, provider queue, permissions and campaign. Record a quality score in the Authority calendar.',today);
     end if;
     select min(d) into gap from (
       select greatest(first_day,today)+j d from generate_series(0,29) j
     ) days where extract(isodow from d)<=5 and
       (select count(*) from content_plan_items i join social_posts p on p.id=i.social_post_id
          where i.client_id=c.id and i.planned_date=d and i.authority_format is not null
          and i.retired_at is null and i.hold is null and p.review_status='approved'
          and (p.publish_status='scheduled' or (p.publish_status='published' and p.published_url is not null and p.external_post_id is not null)))
       < 2*greatest(1,(select count(*) from client_brand_workspaces where client_id=c.id));
     if gap is not null then perform authority_task(c.id,'coverage','Under 30 days of approved social coverage',
       'First incomplete weekday '||gap||'. Check the calendar for missing stills, Reels, GBP posts or holds.',today); end if;
   end if;
   if exists(select from content_plan_items i join social_posts p on p.id=i.social_post_id
      where i.client_id=c.id and i.authority_format is not null and i.retired_at is null and i.planned_date<=today+21
       and p.review_status='in_review') then
     perform authority_task(c.id,'review','Review the upcoming social calendar for '||c.name,
        'Check captions, destinations and final media. Approve and schedule only the reviewed selection.',today);
   end if;
   if exists(select from content_plan_items i left join social_posts p on p.id=i.social_post_id
      where i.client_id=c.id and i.authority_format is not null and i.retired_at is null and i.planned_date<today
        and (p.publish_status is distinct from 'published' or p.external_post_id is null or p.published_url is null)) then
     perform authority_task(c.id,'verification','Verify overdue social deliveries for '||c.name,
       'Reconcile provider IDs and live URLs before retrying any unresolved delivery.',today);
   end if;
   if extract(day from today)=1 then
     perform authority_task(c.id,'results:'||today,'Review prior month campaign performance',
       'Compare verified stills, Reels and Google Business Profile results and update campaign topics.',today);
   end if;
  exception when others then
   get stacked diagnostics err=message_text;
   opened:=previous;
   perform authority_task(c.id,'error','Authority automation needs review for '||c.name,err,today);
  end;
 end loop;
 return opened;
end $function$;
CREATE OR REPLACE FUNCTION public.authority_service_in_scope(p_client uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  with scope as materialized (
    select service_key, kind, enabled, source, quantity, package_id
    from public.client_entitlements_for(p_client)
    where client_id=p_client and service_key in ('social','gbp','social_posts','gbp_posts','blog_posts')
  )
  select exists (
    select from public.clients c
    left join public.client_authority_packages a on a.client_id=c.id
    where c.id=p_client and (select count(distinct service_key) from scope)=5
       and c.service_scope='full' and a.paused_at is null
      and (a.client_id is null or a.source='owner_directive' or exists (
        select from public.client_onboarding_items i where i.client_id=c.id
          and i.item_key='authority_package' and i.status='verified'
          and i.verified_by is not null and i.last_verified_at is not null))
      and not exists (
        select from scope e where e.source <> 'none' and (not e.enabled or (e.kind='quota' and coalesce(e.quantity,0)<=0)))
      and (
        (a.client_id is not null and not exists(select from scope p where p.package_id is not null))
        or (select count(distinct e.service_key) from scope e where e.enabled
              and e.quantity>0 and e.service_key in ('social_posts','gbp_posts','blog_posts'))=3
      )
  )
$function$;
CREATE OR REPLACE FUNCTION public.content_draft_open_weekly(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  t tasks;
  d content_drafts;
  i content_plan_items;
  v_week date := date_trunc('week', (now() at time zone 'America/Chicago'))::date;
  v_kw text;
  v_slot uuid;
  v_brand uuid;
begin
  if not drafter_caller_is_service() then
    raise exception 'content_draft_open_weekly runs only in the content-drafter function' using errcode = '42501';
  end if;
  perform set_config('compass.content_draft_write', 'on', true);
  select * into t from tasks where id = (p->>'task_id')::uuid for update;
  if t.id is null or t.key is distinct from 'blog_post' then
    raise exception 'No such weekly blog task' using errcode = 'P0002';
  end if;
  -- A Sunday request may be due next week. The planner week follows the
  -- actual due date, so planned_date always belongs to its slot.
  v_week := date_trunc('week', coalesce(t.due_date, (now() at time zone 'America/Chicago')::date))::date;
  select * into d from content_drafts where source_task_id = t.id;
  -- draft_supersede_v1: a retired request is terminal; its task is never redrafted.
  if d.status = 'superseded' then
    raise exception 'draft_superseded: this task''s draft % was retired as superseded by %; nothing to draft', d.id, d.superseded_by
      using errcode = '22023';
  end if;
  if d.id is not null then
    perform set_config('compass.content_draft_write', '', true);
    return jsonb_build_object('draft_id', d.id, 'plan_item_id', d.plan_item_id, 'status', d.status, 'reused', true);
  end if;
  if t.status = 'done' then
    raise exception 'The weekly blog task is done' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p->>'topic', '')), '') is null
     or coalesce(p->>'search_intent', '') not in ('navigational', 'informational', 'commercial', 'transactional') then
    raise exception 'A weekly blog draft names its topic and search intent' using errcode = '22023';
  end if;

  select keyword into v_kw from keywords where id = nullif(p->>'keyword_id', '')::uuid
    and client_id = t.client_id and is_active;
  if v_kw is null then
    raise exception 'Choose an active governed keyword before generating this item' using errcode = '22023';
  end if;
  -- core_keyword_weekly_v1: a standard slot's draft needs a core-grounded keyword.
  if substring(coalesce(t.notes, '') from 'plan_item:([0-9a-f-]{36})') is not null and not exists (
       select 1 from core_keyword_grounding(t.client_id, nullif(p->>'keyword_id', '')::uuid)) then
    raise exception 'core_keyword_required: choose a keyword of the approved core keyword list (or its named long-tail child)'
      using errcode = '22023';
  end if;

  select id into v_brand from client_brand_workspaces
   where client_id = t.client_id and nullif(p->>'service_id', '')::uuid = any(service_ids);
  v_slot := substring(coalesce(t.notes, '') from 'plan_item:([0-9a-f-]{36})')::uuid;
  if v_slot is not null then
    -- A task that names its slot is bound to it: lock that exact slot, then
    -- use it or refuse with the reason. No other or new slot is substituted,
    -- so a hold, a delivery or another task's draft is never worked around.
    -- The lock also serialises two tasks naming the same slot.
    select * into i from content_plan_items x where x.id = v_slot and x.client_id = t.client_id for update;
    if i.id is null then
      raise exception 'The blog slot this task names no longer exists; replan it before drafting' using errcode = '22023';
    elsif i.deliverable <> 'blog' then
      raise exception 'The slot this task names is not a blog slot' using errcode = '22023';
    elsif i.hold = 'blocked' then
      raise exception 'The blog slot this task names is blocked (%); clear the hold before drafting', coalesce(i.hold_reason, 'no reason given')
        using errcode = '22023';
    elsif i.hold = 'delivered' or i.content_post_id is not null then
      raise exception 'The blog slot this task names is already delivered or linked to a post' using errcode = '22023';
    elsif exists (select 1 from content_drafts y where y.plan_item_id = i.id and y.status <> 'superseded') then
      raise exception 'The blog slot this task names already has a draft; continue that draft instead' using errcode = '22023';
    elsif i.brand_workspace_id is not null and i.brand_workspace_id is distinct from v_brand then
      raise exception 'This blog slot is for another brand site; choose a keyword and service of that brand' using errcode = '22023';
    end if;
  else
    -- A task without a named slot (every task before the standard): this
    -- week's empty blog slot of the same brand (or none), or a new one.
    select * into i from content_plan_items x
     where x.client_id = t.client_id and x.week_start = v_week and x.deliverable = 'blog'
       and x.content_post_id is null and x.hold is null
       and (x.brand_workspace_id is null or x.brand_workspace_id is not distinct from v_brand)
       and not exists (select 1 from content_drafts y where y.plan_item_id = x.id and y.status <> 'superseded')
     order by (x.brand_workspace_id is not distinct from v_brand) desc, x.created_at limit 1 for update;
    if i.id is null then
      insert into content_plan_items (client_id, week_start, deliverable, purpose, topic, search_intent, keyword_id, service_id, planned_date, notes)
      values (t.client_id, v_week, 'blog', 'educational', left(p->>'topic', 200), p->>'search_intent',
              nullif(p->>'keyword_id', '')::uuid, nullif(p->>'service_id', '')::uuid, coalesce(t.due_date, v_week+2), 'The weekly blog (opened by the worker).')
      returning * into i;
    end if;
  end if;
  select keyword into v_kw from keywords where id = nullif(p->>'keyword_id', '')::uuid and client_id = t.client_id;

  insert into content_drafts (client_id, plan_item_id, deliverable, topic, primary_keyword, keyword_id, search_intent, service_id,
                              source_task_id, request_note)
  values (t.client_id, i.id, 'blog', left(p->>'topic', 200), coalesce(v_kw, nullif(btrim(coalesce(p->>'primary_keyword', '')), '')),
          nullif(p->>'keyword_id', '')::uuid, p->>'search_intent', nullif(p->>'service_id', '')::uuid, t.id,
          'The weekly blog post.')
  returning * into d;
  if v_slot is not null then
    perform core_keyword_record(t.client_id, d.keyword_id, 'content_draft', d.id, i.id);
  end if;
  update tasks set status = 'in_progress' where id = t.id and status = 'open';
  perform set_config('compass.content_draft_write', '', true);
  return jsonb_build_object('draft_id', d.id, 'plan_item_id', i.id, 'status', d.status, 'reused', false);
end $function$;
CREATE OR REPLACE FUNCTION public.content_draft_request(p_plan_item_id uuid, p_page_type text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  i content_plan_items;
  d content_drafts;
  v_task uuid;
  v_kw text;
  v_keyword keywords;
begin
  if not post_caller_is_human() then
    raise exception 'Only a signed-in teammate requests a draft' using errcode = '42501';
  end if;
  select * into i from content_plan_items where id = p_plan_item_id for update;
  if i.id is null then raise exception 'No such plan item' using errcode = 'P0002'; end if;
  -- not_delivered_v1: a slot closed as not delivered by decision is never drafted.
  if i.not_delivered_at is not null then
    raise exception 'This slot was closed as not delivered by decision (%); nothing is drafted for it', i.not_delivered_reason
      using errcode = '22023';
  end if;
  if i.deliverable not in ('blog', 'web_page') then
    raise exception 'Social and Business Profile items are drafted as posts, not here' using errcode = '22023';
  end if;
  if i.deliverable = 'web_page' and coalesce(p_page_type, '') not in ('service', 'location', 'use_case', 'commercial_landing', 'comparison') then
    raise exception 'Choose the page type' using errcode = '22023';
  end if;
  -- A location page only from an Authority location_page opportunity: never a
  -- service × city matrix.
  if p_page_type = 'location' and not exists (
       select 1 from authority_opportunities o where o.id = i.authority_opportunity_id and o.content_type = 'location_page') then
    raise exception 'A location page needs an Authority location_page opportunity behind it' using errcode = '22023';
  end if;
  select * into d from content_drafts where plan_item_id = i.id and status = 'requested';
  if d.id is not null then
    perform fire_foundation_worker(i.client_id, 'Content draft request ' || d.id);
    return jsonb_build_object('draft_id', d.id, 'reused', true);
  end if;
  if exists (select 1 from content_drafts where plan_item_id = i.id and status in ('draft', 'in_review', 'approved')) then
    raise exception 'This item already has a draft; open it, or regenerate it from there' using errcode = '22023';
  end if;
  select * into v_keyword from keywords where id = i.keyword_id and client_id = i.client_id and is_active;
  v_kw := v_keyword.keyword;
  if v_kw is null then
    raise exception 'Choose an active governed keyword before generating this item' using errcode = '22023';
  end if;
  if (i.search_intent is not null and i.search_intent is distinct from v_keyword.intent)
     or (i.service_id is not null and i.service_id is distinct from v_keyword.service_id) then
    raise exception 'The plan must match the governed keyword intent and service' using errcode = '22023';
  end if;
  perform set_config('compass.content_draft_system', 'on', true);
  insert into content_drafts (client_id, plan_item_id, deliverable, page_type, topic, primary_keyword, keyword_id, search_intent,
                              service_id, authority_opportunity_id, target_url, request_note, requested_by)
  values (i.client_id, i.id, i.deliverable, case when i.deliverable = 'web_page' then p_page_type end, i.topic, v_kw, i.keyword_id,
          v_keyword.intent, v_keyword.service_id, i.authority_opportunity_id, i.target_url, nullif(btrim(coalesce(p_note, '')), ''), task_actor())
  returning * into d;
  insert into tasks (client_id, title, notes, owner, key)
  values (i.client_id, left(format('Draft %s: %s', case i.deliverable when 'blog' then 'blog' else 'web page' end, i.topic), 200),
          format('Content draft request %s. The foundation-worker skill''s "Content draft request" playbook writes it through '
                 'the content-drafter function (brief → check → submit); the draft stops in human review and nothing is '
                 'published.', d.id),
          'CLAUDE', 'content_draft:' || d.id)
  returning id into v_task;
  update content_drafts set request_task_id = v_task where id = d.id;
  perform set_config('compass.content_draft_system', '', true);
  perform fire_foundation_worker(i.client_id, 'Content draft request ' || d.id);
  return jsonb_build_object('draft_id', d.id, 'task_id', v_task, 'reused', false);
end $function$;
CREATE OR REPLACE FUNCTION public.content_draft_write(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  d content_drafts;
  t tasks;
  c jsonb := p->'content';
  v_claim uuid;
begin
  if not drafter_caller_is_service() then
    raise exception 'content_draft_write runs only in the content-drafter function' using errcode = '42501';
  end if;
  perform set_config('compass.content_draft_write', 'on', true);
  select * into d from content_drafts where id = (p->>'draft_id')::uuid for update;
  if d.id is null then raise exception 'No such draft' using errcode = 'P0002'; end if;
  if d.status not in ('requested', 'draft', 'rejected') then
    raise exception 'The draft is %; nothing to write', d.status using errcode = '23514';
  end if;
  select * into t from tasks where id = coalesce(d.request_task_id, d.source_task_id);
  if t.claimed_by is not null and t.claimed_at > now() - interval '1 hour'
     and t.claimed_by is distinct from nullif(btrim(coalesce(p->>'claimant', '')), '') then
    raise exception 'claimed_by_other: % holds this draft''s task until %', t.claimed_by, t.claimed_at + interval '1 hour'
      using errcode = 'CD409';
  end if;
  -- blog_tldr_v1: a brief that carries the TL;DR rule requires the summary.
  if d.deliverable = 'blog' and coalesce((p->'brief'->'tldr'->>'required')::boolean, false)
     and nullif(btrim(coalesce(c->>'tldr', '')), '') is null then
    raise exception 'tldr_missing: every new blog starts with a TL;DR (2-3 plain sentences under the title)' using errcode = '23514';
  end if;
  delete from content_draft_claims where draft_id = d.id;
  for v_claim in select (x)::uuid from jsonb_array_elements_text(coalesce(p->'claim_ids', '[]')) x loop
    insert into content_draft_claims (draft_id, client_id, claim_id) values (d.id, d.client_id, v_claim);
  end loop;
  update content_drafts set
    brief = p->'brief', brief_hash = p->>'brief_hash', runtime = p->>'runtime', lint = p->'lint',
    title = c->>'title', slug = c->>'slug', meta_title = c->>'meta_title', meta_description = c->>'meta_description',
    h1 = c->>'h1', tldr = nullif(btrim(c->>'tldr'), ''), outline = c->'outline', body_markdown = c->>'body_markdown', internal_links = c->'internal_links',
    cta = c->'cta', structured_data = c->'structured_data',
    status = case when coalesce((p->>'submit')::boolean, true) then 'in_review' else 'draft' end
  where id = d.id
  returning * into d;
  if d.request_task_id is not null then
    update tasks set status = 'done' where id = d.request_task_id and status <> 'done';
  end if;
  perform set_config('compass.content_draft_write', '', true);
  return jsonb_build_object('draft_id', d.id, 'status', d.status, 'version', d.version, 'word_count', d.word_count);
end $function$;
CREATE OR REPLACE FUNCTION public.content_draft_write_with_hero(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare h jsonb := p->'content'->'hero';
begin
  if not drafter_caller_is_service() then
    raise exception 'content_draft_write_with_hero runs only in the content-drafter function' using errcode = '42501';
  end if;
  if jsonb_typeof(h) is distinct from 'object' then
    raise exception 'A hero is { asset_id, alt }' using errcode = '22023';
  end if;
  perform set_config('compass.content_draft_write', 'on', true);
  update content_drafts set hero_asset_id = (h->>'asset_id')::uuid, hero_alt = h->>'alt'
   where id = (p->>'draft_id')::uuid
     and (hero_asset_id, hero_alt) is distinct from ((h->>'asset_id')::uuid, nullif(btrim(h->>'alt'), ''));
  perform set_config('compass.content_draft_write', '', true);
  return content_draft_write(jsonb_set(p, '{content}', (p->'content') - 'hero'));
end $function$;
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
      and not exists (select 1 from public.client_authority_packages ap where ap.client_id = cl.id and ap.paused_at is not null)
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
      and not exists (select 1 from public.client_authority_packages ap where ap.client_id = cl.id and ap.paused_at is not null)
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
CREATE OR REPLACE FUNCTION public.delivery_week_report(p_client_id uuid DEFAULT NULL::uuid, p_from date DEFAULT NULL::date, p_through date DEFAULT NULL::date, p_preview_week date DEFAULT NULL::date)
 RETURNS TABLE(client_id uuid, unit_kind text, brand_workspace_id uuid, unit_name text, week_start date, deliverable text, standard text, target integer, credited integer, published integer, open_slots integer, v1_retiring integer, v1_retired integer, over_capacity integer, gbp_overflow integer, remaining integer, over_target integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with rng as (
    select delivery_week_start(coalesce(p_from, delivery_today())) as w0,
           delivery_week_start(coalesce(p_through, coalesce(p_from, delivery_today()) + 35)) as w1
  ),
  cl as (
    select c.id as client_id, c.name,
           coalesce(client_weekly_first_week(c.id), delivery_next_monday(p_preview_week)) as first_week,
           client_weekly_first_week(c.id) is not null as adopted,
           (select s from delivery_standards s where s.cadence = 'weekly' order by s.version desc limit 1) as latest,
           cardinality(delivery_gbp_locations(c.id)) as nloc
    from clients c
    where (p_client_id is null or c.id = p_client_id)
      and (exists (select 1 from client_delivery_standards d where d.client_id = c.id)
           or exists (select 1 from client_weekly_delivery_standards d where d.client_id = c.id))
  ),
  weeks as (select x::date as w from rng, generate_series(rng.w0, rng.w1, interval '7 days') x),
  units as (
    select cl.client_id, 'brand'::text as unit_kind, ws.id as bid, ws.name as unit_name from cl join client_brand_workspaces ws on ws.client_id = cl.client_id
    union all
    select cl.client_id, 'client', null::uuid, cl.name from cl
     where not exists (select 1 from client_brand_workspaces ws where ws.client_id = cl.client_id)
    union all
    select cl.client_id, 'unattributed', null::uuid, 'Unattributed' from cl
     where exists (select 1 from client_brand_workspaces ws where ws.client_id = cl.client_id)
  ),
  items as (
    select x.*, cl.first_week,
           x.kind = 'slot' and not x.retired and not x.done and delivery_v1_slot_retirable(x.plan_item_id, cl.first_week) as retiring
    from cl cross join rng cross join lateral delivery_items(cl.client_id, rng.w0, rng.w1 + 6) x
  ),
  grid as (
    select u.*, wk.w, dk.deliverable, cl.first_week, cl.adopted, cl.nloc,
           case when cl.first_week is null or wk.w < cl.first_week then null
                when cl.adopted then client_weekly_delivery_standard(u.client_id, wk.w)
                else cl.latest end as std
    from units u join cl on cl.client_id = u.client_id cross join weeks wk
    cross join (values ('blog_posts'), ('facebook_posts'), ('gbp_posts')) dk(deliverable)
  ),
  rows as (
    select g.client_id, g.unit_kind, g.bid, g.unit_name, g.w, g.deliverable, g.nloc,
           case when g.first_week is null then 'monthly' when g.w < g.first_week then 'before weekly'
                when g.adopted then 'weekly v' || (g.std).version else 'preview v' || (g.std).version end as standard,
           case when g.unit_kind = 'unattributed' or g.std is null then 0
                else case g.deliverable when 'blog_posts' then (g.std).blog_posts when 'facebook_posts' then (g.std).facebook_posts
                                        else (g.std).gbp_posts end end as target,
           (g.std).gbp_daily_location_cap as cap, case when (g.std).version = 3 then 5 else 7 end as posting_days,
           count(*) filter (where not i.retired and (i.kind <> 'slot' or i.done))::int as credited,
           count(*) filter (where i.done)::int as published,
           count(*) filter (where i.kind = 'slot' and not i.done and not i.retired and not i.retiring)::int as open_slots,
           count(*) filter (where i.retiring)::int as v1_retiring,
           count(*) filter (where i.retired)::int as v1_retired,
           count(*) filter (where i.kind = 'slot' and g.adopted and not i.retired
                                and gbp_slot_capacity_problem(i.plan_item_id,
                                      coalesce(i.social_account_id, case when g.nloc = 1 then (delivery_gbp_locations(g.client_id))[1] end)) is not null)::int as over_capacity
    from grid g
    left join items i on i.client_id = g.client_id and i.week_start = g.w and i.deliverable = g.deliverable
      and i.unit_kind = g.unit_kind and i.brand_workspace_id is not distinct from g.bid
    group by g.client_id, g.unit_kind, g.bid, g.unit_name, g.w, g.deliverable, g.nloc, g.first_week, g.adopted, g.std
  ),
  gbp as (
    -- Free (location, day) cells of the client-week after its kept posts and
    -- slots, against every site's remaining GBP need.
    select r.client_id, r.w,
           greatest(0, sum(greatest(r.target - r.credited - r.open_slots, 0))
                       - greatest(0, max(r.cap) * max(r.nloc) * max(r.posting_days) - sum(r.credited + r.open_slots)))::int as overflow
    from rows r where r.deliverable = 'gbp_posts' and r.cap is not null and r.nloc > 0
    group by r.client_id, r.w
  )
  select r.client_id, r.unit_kind, r.bid, r.unit_name, r.w, r.deliverable, r.standard, r.target, r.credited, r.published,
         r.open_slots, r.v1_retiring, r.v1_retired, r.over_capacity,
         case when r.deliverable = 'gbp_posts' then g.overflow end,
         greatest(r.target - r.credited - r.open_slots, 0), greatest(r.credited + r.open_slots - r.target, 0)
  from rows r left join gbp g on g.client_id = r.client_id and g.w = r.w
  order by r.client_id, case r.unit_kind when 'unattributed' then 1 else 0 end, r.unit_name, r.w, r.deliverable
$function$;
CREATE OR REPLACE FUNCTION public.drafter_write(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_client uuid := (p->>'client_id')::uuid;
  v_brief jsonb := p->'brief';
  v_target jsonb := v_brief->'target';
  v_copy text := p->>'copy';
  v_claims uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p->'claim_ids', '[]')) x), '{}');
  v_assets uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p->'asset_ids', '[]')) x), '{}');
  v_allowed uuid[];
  v_service uuid := nullif(v_target->'service'->>'id', '')::uuid;
  v_page text;
  v_cta_type text := nullif(v_target->'cta'->>'type', '');
  v_cta_url text := nullif(v_target->'cta'->>'url', '');
  v_run uuid;
  v_post uuid;
  v_task uuid;
  i int;
  -- 0053: an Authority hand-off
  v_opp uuid := nullif(p->>'authority_opportunity_id', '')::uuid;
  o authority_opportunities;
  v_req tasks;
  v_latest uuid;
  v_site text;
  v_pref uuid[];
  v_evidence uuid[];
  -- 0054
  v_policy text;
  -- Facebook drafts (20261011040000)
  v_channel text := coalesce(v_target->>'channel', '');
  v_account uuid;
begin
  if not drafter_caller_is_service() then
    raise exception 'drafter_write runs only in the post-drafter function' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('compass.drafter_write', 'on', true);

  if v_client is null or v_brief is null or v_target is null or nullif(btrim(coalesce(v_copy, '')), '') is null then
    raise exception 'drafter_write needs client_id, brief, target and copy' using errcode = 'check_violation';
  end if;
  if (v_brief->'client'->>'id')::uuid is distinct from v_client then
    raise exception 'The brief is for another client' using errcode = 'check_violation';
  end if;
  if coalesce((p->'lint'->>'ok')::boolean, false) is not true then
    raise exception 'Only a draft that passed the linter is written' using errcode = 'check_violation';
  end if;
  if v_channel not in ('google_business', 'facebook') then
    raise exception 'The drafter writes Business Profile and Facebook posts only' using errcode = 'check_violation';
  end if;
  -- A Facebook draft: a standard post with no button, on one of this
  -- client's Facebook Pages named explicitly by the brief, with at most one
  -- image that is a stored, hashed brand asset of this client. Authority
  -- hand-offs stay Business Profile only.
  if v_channel = 'facebook' then
    if coalesce(v_target->>'post_type', '') <> 'standard' or nullif(v_target->'offer'->>'id', '') is not null then
      raise exception 'A drafted Facebook post is a standard post' using errcode = 'check_violation';
    end if;
    if v_cta_type is not null or v_cta_url is not null then
      raise exception 'Facebook posts carry no button' using errcode = 'check_violation';
    end if;
    if v_opp is not null then
      raise exception 'Authority hand-offs draft Business Profile posts only' using errcode = 'check_violation';
    end if;
    v_account := nullif(v_target->'social_account'->>'id', '')::uuid;
    if v_account is null or not exists (select 1 from social_accounts
                                         where id = v_account and client_id = v_client and platform::text = 'facebook') then
      raise exception 'A Facebook draft names one of this client''s Facebook Pages' using errcode = 'check_violation';
    end if;
    if cardinality(v_assets) > 1 then
      raise exception 'Facebook posts take one image in v1' using errcode = 'check_violation';
    end if;
    if exists (select 1 from unnest(v_assets) x
                left join brand_assets b on b.id = x and b.client_id = v_client
               where b.id is null or b.storage_path is null or b.content_hash is null
                  or b.kind::text not in ('photo', 'social_post')) then
      raise exception 'A Facebook image is a stored, hashed photo or social graphic of this client' using errcode = 'check_violation';
    end if;
  end if;
  -- core_keyword_gate_v1: every draft (worker, operator or teammate) is for a
  -- keyword of its target site's approved core list, with that keyword's own
  -- service, page and site; no approved list (absent, proposed or revoked) → refused.
  -- core_keyword_gate_v2 (20261028170000): the keyword's own site program and
  -- owner page, for a post; the brief must name that owner (a brief from an
  -- older drafter does not, and is refused: regenerate).
  declare
    v_core_kw uuid := nullif(v_target->'keyword'->>'id', '')::uuid;
    v_core_problem text := core_keyword_eligibility(v_client, null, v_core_kw, v_service, 'post');
    v_core_owner jsonb := keyword_owner(v_client, null, v_core_kw, 'post');
  begin
    if core_keyword_exempt(v_client) and coalesce(p->>'claimant', '') not like 'worker-routine:%' then
      null;  -- Tom's recorded exception; unattended runs are never exempt
    elsif v_core_kw is null then
      raise exception 'core_keyword_required: a draft names a keyword of its site''s approved core keyword list' using errcode = 'check_violation';
    elsif v_core_problem is not null then
      raise exception '%', v_core_problem using errcode = 'check_violation';
    elsif core_norm_url(v_target->'owner_page'->>'url') is distinct from v_core_owner->>'url' then
      raise exception 'owner_page_mismatch: the brief names % as the owner page, not the keyword''s owner %; regenerate the brief',
        coalesce(v_target->'owner_page'->>'url', 'nothing'), v_core_owner->>'url' using errcode = 'check_violation';
    elsif v_core_owner->>'program_id' is not null and (v_brief->'gate'->>'brand_workspace_id') is distinct from v_core_owner->>'program_id' then
      raise exception 'keyword_not_eligible: the brief is for another brand site than the keyword''s' using errcode = 'check_violation';
    end if;
  end;
  -- drafter_image_governance_v1 (20261120000000): an unattended draft
  -- attaches only files approved for creative use (a photo of the client's
  -- own work), or says why it has none.
  if coalesce(p->>'claimant', '') like 'worker-routine:%' then
    if exists (select 1 from unnest(v_assets) x left join brand_assets a on a.id = x
                where a.id is null or a.client_id <> v_client or a.creative_use <> 'approved'
                   or (a.kind::text = 'photo' and a.depicts_own_work is not true)) then
      raise exception 'image_not_approved: an unattended draft uses only brand files approved for creative use (a photo must show the client''s own work)'
        using errcode = 'check_violation';
    end if;
    if cardinality(v_assets) = 0 and nullif(btrim(coalesce(p->>'no_image_reason', '')), '') is null then
      raise exception 'image_or_reason_required: an unattended draft attaches an approved image or says why it has none (no_image_reason)'
        using errcode = 'check_violation';
    end if;
  end if;
  -- Claims: only ones the brief allowed.
  select coalesce(array_agg((c->>'id')::uuid), '{}') into v_allowed
    from jsonb_array_elements(coalesce(v_brief->'allowed_facts'->'claims', '[]')) c;
  if not (v_claims <@ v_allowed) then
    raise exception 'A linked claim is not in the brief' using errcode = 'check_violation';
  end if;
  if v_channel = 'google_business' and cardinality(v_assets) > 1 then
    raise exception 'Business Profile posts take one photo in v1' using errcode = 'check_violation';
  end if;
  -- The button goes to the keyword's owner page (20261028170000); a related
  -- service, when named, is an approved service of this client. With no
  -- resolvable owner (an exempt client's legacy keyword), the service page.
  if v_service is not null and not exists (select 1 from services where id = v_service and client_id = v_client and status = 'approved') then
    raise exception 'The target service is not an approved service of this client' using errcode = 'check_violation';
  end if;
  if v_cta_type is not null and v_cta_type <> 'CALL' then
    v_page := coalesce(keyword_owner(v_client, null, nullif(v_target->'keyword'->>'id', '')::uuid, null)->>'url',
                       (select core_norm_url(page_url) from services where id = v_service and client_id = v_client and status = 'approved'));
    if v_page is null or core_norm_url(v_cta_url) is distinct from v_page then
      raise exception 'The button must link to the keyword''s owner page' using errcode = 'check_violation';
    end if;
  end if;
  -- 0053: a draft for an Authority opportunity. Authority only narrows: every
  -- check above still applies, and each of these refuses (AU409, nothing
  -- written) when the opportunity and the Drafter's own target disagree, when
  -- the recommendation is no longer current, or when no teammate asked.
  if v_opp is not null then
    select * into o from authority_opportunities where id = v_opp for update;
    if o.id is null or o.client_id is distinct from v_client then
      raise exception 'authority_conflict opportunity_not_found: No such Authority opportunity for this client' using errcode = 'AU409';
    end if;
    select r.id, r.inventory->>'site' into v_latest, v_site from authority_runs r
     where r.client_id = v_client and r.status = 'completed' order by r.finished_at desc, r.id limit 1;
    if not o.present or o.last_seen_run_id is distinct from v_latest then
      raise exception 'authority_conflict opportunity_not_current: The latest analysis no longer reports this opportunity' using errcode = 'AU409';
    end if;
    if nullif(p->>'authority_run_id', '') is not null and (p->>'authority_run_id')::uuid is distinct from o.last_seen_run_id then
      raise exception 'authority_conflict authority_stale: Requested against analysis run %, the current one is %', p->>'authority_run_id', o.last_seen_run_id using errcode = 'AU409';
    end if;
    if o.status = 'dismissed' then
      raise exception 'authority_conflict dismissed: The opportunity is dismissed' using errcode = 'AU409';
    end if;
    if o.content_type is distinct from 'gbp_post' or o.section <> 'ready' or o.action <> 'create' then
      raise exception 'authority_conflict not_ready: The analysis does not mark this post ready to create' using errcode = 'AU409';
    end if;
    if o.eligible_from is not null and o.eligible_from > (now() at time zone 'America/Chicago')::date then
      raise exception 'authority_conflict cadence_active: Not eligible until %', o.eligible_from using errcode = 'AU409';
    end if;
    if o.key is distinct from format('gbp_post:%s:%s', v_service, v_target->>'search_intent')
       or o.service_id is distinct from v_service or o.intent is distinct from v_target->>'search_intent'
       or o.keyword_id is distinct from nullif(v_target->'keyword'->>'id', '')::uuid
       or coalesce(v_target->>'post_type', '') <> 'standard' or nullif(v_target->'offer'->>'id', '') is not null
       or (o.opportunity->'target'->>'cta') is distinct from v_cta_type
       or o.target_path is distinct from authority_norm_path(v_page, v_site) then
      raise exception 'authority_conflict target_mismatch: The Drafter''s target differs from the Authority opportunity' using errcode = 'AU409';
    end if;
    if (v_brief->'authority'->>'opportunity_id') is distinct from v_opp::text then
      raise exception 'authority_conflict brief_mismatch: The brief was not built for this Authority opportunity' using errcode = 'AU409';
    end if;
    select coalesce(array_agg(x::uuid), '{}') into v_pref from jsonb_array_elements_text(coalesce(v_brief->'authority'->'preferred_claim_ids', '[]')) x;
    select coalesce(array_agg(x::uuid), '{}') into v_evidence from jsonb_array_elements_text(coalesce(o.opportunity->'evidence_claim_ids', '[]')) x;
    if not (v_pref <@ v_evidence and v_evidence <@ v_pref) or not (v_pref <@ v_allowed) then
      raise exception 'authority_conflict evidence_ineligible: Authority''s preferred evidence is not the analysis''s, or not a claim the brief allows' using errcode = 'AU409';
    end if;
    if exists (select 1 from authority_opportunity_links l
                where l.opportunity_id = o.id and l.kind = 'social_post'
                  and l.created_at >= coalesce(o.cycle_started_at, '-infinity'::timestamptz)
                  and authority_link_state(l) in ('active', 'done')) then
      raise exception 'authority_conflict already_in_progress: A draft for this opportunity is already in review or approved' using errcode = 'AU409';
    end if;
    select * into v_req from tasks
     where client_id = v_client and key = 'authority_draft:' || o.id and status in ('open', 'in_progress') for update;
    if v_req.id is null
       or not exists (select 1 from authority_opportunity_events e
                       where e.opportunity_id = o.id and e.kind = 'decision' and e.actor_kind = 'team'
                         and e.detail->>'action' = 'request_draft' and e.detail->>'task_id' = v_req.id::text) then
      raise exception 'authority_conflict not_requested: No open Draft with AI request from a teammate for this opportunity' using errcode = 'AU409';
    end if;
    -- authority_draft_claims_v1: a live claim on the request binds the write.
    if v_req.claimed_by is not null and v_req.claimed_at > now() - interval '1 hour'
       and v_req.claimed_by is distinct from nullif(btrim(coalesce(p->>'claimant', '')), '') then
      raise exception 'claimed_by_other: % holds this Draft with AI request until %', v_req.claimed_by, v_req.claimed_at + interval '1 hour'
        using errcode = 'CD409';
    end if;
    -- Cadence, live (the analysis may be older than the last post).
    if exists (select 1 from social_posts sp
                where sp.client_id = v_client and sp.platform::text = 'google_business' and sp.service_id = v_service
                  and sp.search_intent = v_target->>'search_intent'
                  and (sp.review_status in ('draft', 'in_review', 'approved') or sp.publish_status::text = 'published')
                  and sp.created_at > now() - interval '21 days') then
      raise exception 'authority_conflict cadence_active: A post for this service and intent was created in the last 21 days' using errcode = 'AU409';
    end if;
  end if;

  -- One open drafter post per client, channel, service and intent (Business
  -- Profile). A Facebook queue holds one open draft per concept instead: no
  -- two open drafted Facebook posts with the same copy or the same image.
  if v_channel = 'facebook' and exists (
       select 1 from social_posts sp
        where sp.client_id = v_client and sp.drafter_run_id is not null and sp.platform::text = 'facebook'
          and sp.review_status in ('draft', 'in_review')
          and (drafter_copy_hash(sp.copy) = drafter_copy_hash(v_copy)
               or exists (select 1 from post_assets pa where pa.post_id = sp.id and pa.brand_asset_id = any (v_assets)))) then
    raise exception 'An open drafted Facebook post already has this copy or this image' using errcode = 'unique_violation';
  end if;
  -- gbp_open_draft_keyword_v1 (20261119220000): one open drafted Business
  -- Profile post per keyword; never two with the same copy or the same image.
  if v_channel = 'google_business' and exists (
       select 1 from social_posts sp
        where sp.client_id = v_client and sp.drafter_run_id is not null and sp.platform::text = 'google_business'
          and sp.review_status in ('draft', 'in_review')
          and ((nullif(v_target->'keyword'->>'id', '') is not null
                and sp.keyword_id = nullif(v_target->'keyword'->>'id', '')::uuid)
               or (nullif(v_target->'keyword'->>'id', '') is null
                   and sp.service_id is not distinct from v_service
                   and sp.search_intent = v_target->>'search_intent')
               or drafter_copy_hash(sp.copy) = drafter_copy_hash(v_copy)
               or exists (select 1 from post_assets pa where pa.post_id = sp.id and pa.brand_asset_id = any (v_assets)))) then
    raise exception 'An open drafted Business Profile post already has this keyword, this copy or this image' using errcode = 'unique_violation';
  end if;


  -- drafter_gbp_destination_v2 (20261027150000): the location the draft names
  -- (one of this client's verified Zernio locations), else the client's only
  -- one. Never chosen between several, never another client's.
  if v_channel = 'google_business' then
    v_account := nullif(v_target->'social_account'->>'id', '')::uuid;
    if v_account is not null then
      perform 1 from social_accounts
       where id = v_account and client_id = v_client and platform::text = 'google_business'
         and publish_provider = 'zernio'
         and nullif(btrim(publish_account_id), '') is not null
         and nullif(btrim(publish_page_id), '') is not null
         and publish_verified_at is not null
       for share;
      if not found then
        raise exception 'A Business Profile draft names one of this client''s verified locations' using errcode = 'check_violation';
      end if;
    elsif exists (
      select 1 from publisher_client_transports
       where client_id = v_client and gbp_transport = 'zernio'
    ) then
      begin
        select id into strict v_account
          from social_accounts
         where client_id = v_client and platform::text = 'google_business'
           and publish_provider = 'zernio'
           and nullif(btrim(publish_account_id), '') is not null
           and nullif(btrim(publish_page_id), '') is not null
           and publish_verified_at is not null
         for share;
      exception
        when no_data_found then
          raise exception 'A Zernio Business Profile draft needs the client''s verified location binding' using errcode = 'check_violation';
        when too_many_rows then
          raise exception 'This client has several Business Profile locations; the draft names one (social_account)' using errcode = 'check_violation';
      end;
    end if;
  end if;

  insert into drafter_runs (client_id, requested_via, requested_by, target, brief_version, brief_hash, brief,
                            claim_ids, runtime, attempt, lint, copy_hash, status, authority_opportunity_id)
  values (v_client, coalesce(p->>'requested_via', 'worker'), nullif(p->>'requested_by', '')::uuid, v_target,
          p->>'brief_version', p->>'brief_hash', v_brief, v_claims, p->>'runtime',
          coalesce((p->>'attempt')::int, 1), p->'lint', drafter_copy_hash(v_copy), 'writing', v_opp)
  returning id into v_run;

  insert into social_posts (client_id, platform, post_type, search_intent, service_id, keyword_id, offer_id,
                            cta_type, cta_url, copy, crm_facts_only, drafter_run_id, social_account_id, no_image_reason)
  values (v_client, (v_target->>'channel')::social_platform, v_target->>'post_type', v_target->>'search_intent',
          v_service, nullif(v_target->'keyword'->>'id', '')::uuid, nullif(v_target->'offer'->>'id', '')::uuid,
          v_cta_type, v_cta_url, v_copy, false, v_run, v_account,
          case when cardinality(v_assets) = 0 then left(nullif(btrim(coalesce(p->>'no_image_reason', '')), ''), 300) end)
  returning id into v_post;

  insert into post_claims (post_id, client_id, claim_id)
  select v_post, v_client, c from unnest(v_claims) c;
  i := 0;
  while i < cardinality(v_assets) loop
    i := i + 1;
    insert into post_assets (post_id, client_id, brand_asset_id, sort_order) values (v_post, v_client, v_assets[i], i);
  end loop;

  -- 0054: a post whose client and channel require creative stays a draft
  -- (creative_status 'needed'); the Creative Engine submits it with its
  -- creative. Policy none / optional: submitted exactly as before.
  select creative_policy into v_policy from social_posts where id = v_post;
  if v_policy is distinct from 'required' then
    update social_posts set review_status = 'in_review' where id = v_post returning review_task_id into v_task;
  end if;
  update drafter_runs set status = 'submitted', post_id = v_post where id = v_run;

  -- 0053: the post drives the opportunity's lifecycle (in review → in
  -- progress, approved → completed); the request is done, not linked.
  if v_opp is not null then
    perform authority_decide(v_opp, 'link', jsonb_build_object('kind', 'social_post', 'id', v_post));
    update tasks set status = 'done', completed_at = now(),
      notes = coalesce(notes || E'\n', '') || format('Drafted: post %s (drafter run %s), %s.', v_post, v_run,
                     case when v_policy = 'required' then 'waiting for its creative' else 'now in review' end)
     where id = v_req.id;
  end if;

  return jsonb_build_object('run_id', v_run, 'post_id', v_post, 'review_task_id', v_task, 'social_account_id', v_account,
    'authority_opportunity_id', v_opp, 'request_task_id', v_req.id, 'creative_policy', v_policy);
end $function$;
CREATE OR REPLACE FUNCTION public.fire_foundation_worker(p_client_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_url text;
  v_token text;
  v_name text;
  v_request bigint;
begin
  v_url := get_secret('ROUTINE_FIRE_URL');
  v_token := get_secret('ROUTINE_FIRE_TOKEN');
  if v_url is null or v_token is null then
    return;
  end if;

  if exists (
    select 1 from worker_fires
    where client_id = p_client_id
      and reason = p_reason
      and created_at > now() - interval '2 minutes'
  ) then
    return;
  end if;

  select name into v_name from clients where id = p_client_id;

  select net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token,
      'anthropic-beta', 'experimental-cc-routine-2026-04-01',
      'anthropic-version', '2023-06-01'
    ),
    body := jsonb_build_object(
      'text', format('CRM event: %s for client "%s" (%s). Run the foundation-worker skill.',
                     p_reason, coalesce(v_name, '?'), p_client_id)
    )
  ) into v_request;

  insert into worker_fires (client_id, reason, request_id)
  values (p_client_id, p_reason, v_request);
end $function$;
CREATE OR REPLACE FUNCTION public.plan_delivery_month(p_client_id uuid, p_month date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  today date := delivery_today();
  m date := date_trunc('month', coalesce(p_month, (now() at time zone 'America/Chicago')::date))::date;
  m_end date := (date_trunc('month', coalesce(p_month, (now() at time zone 'America/Chicago')::date)) + interval '1 month')::date;
  first_day date;
  days date[]; n int; t record; nxt int; i int; d date; made int := 0; got int;
  label text; blocked text;
begin
  if p_client_id is null then raise exception 'Choose a client' using errcode = '22023'; end if;
  -- weekly_delivery_v1 (20261030180000): a month the weekly standard governs is planned week by week;
  -- the monthly loop below then opens its page refresh only.
  if client_weekly_first_week(p_client_id) < m_end then
    for d in select x::date from generate_series(greatest(delivery_next_monday(m), delivery_week_start(delivery_today())), m_end - 1, interval '7 days') x loop
      made := made + plan_delivery_week(p_client_id, d);
    end loop;
    if greatest(m, today) >= m_end then return made; end if;
  end if;
  first_day := greatest(m, today);
  if first_day >= m_end then return 0; end if;
  if (select s.id from client_delivery_standard(p_client_id, m) s) is null then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('delivery-plan:' || p_client_id::text || ':' || m::text, 0));
  select array_agg(x::date order by x) into days
    from generate_series(first_day, m_end - 1, interval '1 day') x where extract(isodow from x) < 6;
  if days is null then
    select array_agg(x::date order by x) into days from generate_series(first_day, m_end - 1, interval '1 day') x;
  end if;
  n := cardinality(days);
  for t in select * from delivery_targets(p_client_id, m) x where x.unit_kind in ('brand', 'client') and x.remaining > 0
                 and (x.deliverable = 'page_refreshes' or coalesce(client_weekly_first_week(p_client_id) >= m_end, true)) loop
    select coalesce(max(standard_seq), 0) into nxt from content_plan_items c
     where c.client_id = p_client_id and c.brand_workspace_id is not distinct from t.brand_workspace_id
       and c.standard_key = t.deliverable and c.standard_month = m;
    label := case t.deliverable when 'blog_posts' then 'Blog' when 'facebook_posts' then 'Facebook post'
                                when 'gbp_posts' then 'Business Profile post' else 'Page refresh' end;
    blocked := case
      when t.deliverable = 'facebook_posts' and t.destination is null then 'No verified Facebook Page for ' || t.unit_name || '.'
      when t.deliverable = 'gbp_posts' and t.destination is null then 'No verified Business Profile location for this client.'
    end;
    for i in 1..t.remaining loop
      d := days[1 + floor((i - 0.5) * n / t.remaining)::int];
      insert into content_plan_items (client_id, week_start, deliverable, channel, purpose, topic, planned_date, notes,
                                      hold, hold_reason, brand_workspace_id, standard_key, standard_month, standard_seq)
      values (p_client_id, d - (extract(isodow from d)::int - 1),
              case t.deliverable when 'blog_posts' then 'blog' when 'facebook_posts' then 'social' when 'gbp_posts' then 'gbp' else 'web_page' end,
              case t.deliverable when 'facebook_posts' then 'facebook'::social_platform when 'gbp_posts' then 'google_business'::social_platform end,
              case when t.deliverable in ('gbp_posts', 'page_refreshes') then 'service' else 'educational' end,
              left(label || ' · ' || t.unit_name || ' · ' || to_char(m, 'FMMonth YYYY'), 200), d,
              'Opened by the monthly delivery standard (v' || t.standard_version || '). Set the topic, intent, service and keyword before drafting.'
                || case when t.deliverable = 'page_refreshes' then ' Refresh an existing page; new pages are not part of the standard.' else '' end,
              case when blocked is not null then 'blocked' end, blocked,
              t.brand_workspace_id, t.deliverable, m, nxt + i)
      on conflict do nothing;
      get diagnostics got = row_count;
      made := made + got;
    end loop;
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
      and not exists (select 1 from public.client_authority_packages ap where ap.client_id = cl.id and ap.paused_at is not null)
      and (client_delivery_standard(cl.id, (now() at time zone 'America/Chicago')::date)).id is not null loop
    made := made + plan_delivery_month(c.id);
  end loop;
  return made;
end $function$;
CREATE OR REPLACE FUNCTION public.plan_delivery_week(p_client_id uuid, p_week date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  today date := delivery_today();
  w date := delivery_week_start(coalesce(p_week, delivery_today()));
  first_day date;
  first_week date := client_weekly_first_week(p_client_id);
  std delivery_standards;
  multi boolean;
  units uuid[]; names text[]; nu int; rot int;
  locs uuid[]; nl int; cap int;
  dk text; n int; label text; v_deliv text; v_channel social_platform; v_purpose text;
  room int[]; ucount int[]; occ int[]; lload int[];
  u int; r int; k int; k2 int; j int; best_d int; best_l int; best_key numeric; key numeric;
  existing int; later int; dayroom int; nxt int; made int := 0; got int; d date;
begin
  if p_client_id is null then raise exception 'Choose a client' using errcode = '22023'; end if;
  std := client_weekly_delivery_standard(p_client_id, w);
  if std.id is null then return 0; end if;
  first_day := greatest(w, today);
  if first_day > w + 6 then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('delivery-plan:' || p_client_id::text || ':' || w::text, 0));

  -- Retire the unattached v1 slots the weekly standard supersedes.
  update content_plan_items i
     set retired_at = now(), retired_hold = i.hold, retired_hold_reason = i.hold_reason, hold = 'blocked',
         hold_reason = left('Retired: superseded by weekly delivery standard v' || std.version || ' from the week of '
                            || to_char(first_week, 'Mon FMDD, YYYY') || '. Kept as history; nothing was attached.', 500)
   where i.client_id = p_client_id and delivery_v1_slot_retirable(i.id, first_week);

  multi := exists (select 1 from client_brand_workspaces where client_id = p_client_id);
  if multi then
    select array_agg(x.id order by x.name, x.id), array_agg(x.name order by x.name, x.id) into units, names
      from client_brand_workspaces x where x.client_id = p_client_id;
  else
    units := array[null::uuid]; names := array[(select name from clients where id = p_client_id)];
  end if;
  nu := cardinality(units);
  rot := (extract(week from w)::int) % nu;   -- rotate who goes first, week by week

  for dk in select unnest(array['blog_posts', 'facebook_posts', 'gbp_posts']) loop
    n := case dk when 'blog_posts' then std.blog_posts when 'facebook_posts' then std.facebook_posts else std.gbp_posts end;
    continue when coalesce(n, 0) = 0;
    v_deliv := case dk when 'blog_posts' then 'blog' when 'facebook_posts' then 'social' else 'gbp' end;
    v_channel := case dk when 'facebook_posts' then 'facebook'::social_platform when 'gbp_posts' then 'google_business'::social_platform end;
    v_purpose := case dk when 'gbp_posts' then 'service' else 'educational' end;
    label := case dk when 'blog_posts' then 'Blog' when 'facebook_posts' then 'Facebook post' else 'Business Profile post' end;
    select sum(delivery_daily_target(n, x::date))::int into dayroom from generate_series(first_day, w + 6, interval '1 day') x;

    -- Each site's items per weekday (index 1..7 = Mon..Sun), then its room:
    -- the week's target less everything dated in the week, and the target of
    -- the days left less what is already dated on them. A rerun later in the
    -- week therefore opens nothing the first run did not, and a day that has
    -- passed is never made up.
    room := array_fill(0, array[nu]); ucount := array_fill(0, array[nu * 7]);
    for u in 1..nu loop
      for j in 1..7 loop
        ucount[(u - 1) * 7 + j] := (select count(*) from delivery_items(p_client_id, w + j - 1, w + j - 1) x
          where x.deliverable = dk and not x.retired and x.brand_workspace_id is not distinct from units[u]
            and x.unit_kind <> 'unattributed');
      end loop;
      select count(*) into existing from delivery_items(p_client_id, w, w + 6) x
       where x.deliverable = dk and not x.retired and x.brand_workspace_id is not distinct from units[u]
         and x.unit_kind <> 'unattributed';
      later := 0;
      for j in (first_day - w + 1)..7 loop later := later + ucount[(u - 1) * 7 + j]; end loop;
      room[u] := greatest(0, least(n - existing, dayroom - later));
    end loop;
    continue when (select coalesce(sum(v), 0) from unnest(room) v) = 0;

    -- GBP cells: (location, day) occupancy from posts and open slots.
    if dk = 'gbp_posts' then
      locs := delivery_gbp_locations(p_client_id); nl := cardinality(locs); cap := std.gbp_daily_location_cap;
      if nl = 0 then locs := array[null::uuid]; nl := 1; cap := null; end if;
      occ := array_fill(0, array[nl * 7]); lload := array_fill(0, array[nl]);
      for k in 1..nl loop
        for j in 1..7 loop
          occ[(k - 1) * 7 + j] := (select count(*) from delivery_items(p_client_id, w + j - 1, w + j - 1) x
            where x.deliverable = 'gbp_posts' and not x.retired and not x.blocked
              and coalesce(x.social_account_id, case when nl = 1 then locs[1] end) is not distinct from locs[k]);
          lload[k] := lload[k] + occ[(k - 1) * 7 + j];
        end loop;
      end loop;
    end if;

    -- Round-robin: round r gives each site (rotated order) its r-th slot.
    for r in 1..(select max(v) from unnest(room) v) loop
      for k in 0..nu - 1 loop
        u := ((k + rot) % nu) + 1;
        continue when room[u] < r;
        best_d := null; best_l := 1; best_key := null;
        if dk = 'gbp_posts' then
          -- A free cell: the site's least-used day, standard-day order, then
          -- the least-loaded location.
          for j in 1..7 loop
            continue when w + j - 1 < first_day
              or (std.version = 3 and dk in ('facebook_posts','gbp_posts')
                  and (j > 5 or ucount[(u - 1) * 7 + j] > 0));
            for k2 in 1..nl loop
              continue when cap is not null and occ[(k2 - 1) * 7 + j] >= cap;
              key := ucount[(u - 1) * 7 + j] * 10000 + delivery_day_rank(w + j - 1) * 100
                     + lload[k2] * 10 + ((k2 - 1 + extract(week from w)::int) % nl);
              if best_key is null or key < best_key then best_key := key; best_d := j; best_l := k2; end if;
            end loop;
          end loop;
        end if;
        if best_d is null then
          -- Blogs and Facebook posts, or a GBP slot with no free cell (over
          -- capacity): the site's least-used day in standard-day order.
          for j in 1..7 loop
            continue when w + j - 1 < first_day
              or (std.version = 3 and dk in ('facebook_posts','gbp_posts')
                  and (j > 5 or ucount[(u - 1) * 7 + j] > 0));
            key := ucount[(u - 1) * 7 + j] * 10000 + delivery_day_rank(w + j - 1) * 100;
            if best_key is null or key < best_key then best_key := key; best_d := j; end if;
          end loop;
          if dk = 'gbp_posts' then
            best_l := 1;
            for k2 in 2..nl loop
              if lload[k2] < lload[best_l] then best_l := k2; end if;
            end loop;
          end if;
        end if;
        d := w + best_d - 1;
        select coalesce(max(standard_week_seq), 0) + 1 into nxt from content_plan_items c
         where c.client_id = p_client_id and c.brand_workspace_id is not distinct from units[u]
           and c.standard_key = dk and c.standard_week = w;
        insert into content_plan_items (client_id, week_start, deliverable, channel, purpose, topic, planned_date, notes,
                                        brand_workspace_id, standard_key, standard_month, standard_week, standard_week_seq, gbp_location_id)
        values (p_client_id, w, v_deliv, v_channel, v_purpose,
                left(label || ' · ' || names[u] || ' · week of ' || to_char(w, 'Mon FMDD, YYYY'), 200), d,
                'Opened by the weekly delivery standard (v' || std.version || '). Set the topic, intent, service and keyword before drafting.',
                units[u], dk, date_trunc('month', d)::date, w, nxt,
                case when dk = 'gbp_posts' then locs[best_l] end)
        on conflict do nothing;
        get diagnostics got = row_count;
        made := made + got;
        ucount[(u - 1) * 7 + best_d] := ucount[(u - 1) * 7 + best_d] + 1;
        if dk = 'gbp_posts' then
          occ[(best_l - 1) * 7 + best_d] := occ[(best_l - 1) * 7 + best_d] + 1;
          lload[best_l] := lload[best_l] + 1;
        end if;
      end loop;
    end loop;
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
      and not exists (select 1 from public.client_authority_packages ap where ap.client_id = cl.id and ap.paused_at is not null)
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
  select cl.id, cl.status into c from clients cl where cl.id = p_client_id and not exists (select 1 from public.client_authority_packages ap where ap.client_id = cl.id and ap.paused_at is not null)
      and cl.status in ('active', 'launching');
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
     where p.deliverable = 'web_page' and p.standard_key = 'page_refreshes' and not exists (select 1 from public.client_authority_packages ap where ap.client_id = p.client_id and ap.paused_at is not null)
      and p.standard_month = v_month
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
CREATE OR REPLACE FUNCTION public.social_slot_claim(p_task_id uuid, p_claimant text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  t tasks; i content_plan_items; r record;
  v_who text := btrim(coalesce(p_claimant, ''));
begin
  if not social_slot_claimant_ok(v_who) then
    raise exception 'A claim names this run''s token, <label>:<run id> (for example worker-routine:<uuid>)' using errcode = '22023';
  end if;
  select * into t from tasks where id = p_task_id for update;
  if t.id is null or t.key not like 'social\_slot:%' then
    raise exception 'No such social slot task' using errcode = 'P0002';
  end if;
  if t.status not in ('open', 'in_progress') then
    return jsonb_build_object('claimed', false, 'reason', 'task_not_open', 'task_status', t.status, 'task_id', t.id);
  end if;
  if t.claimed_by is not null and t.claimed_by <> v_who and t.claimed_at > now() - interval '1 hour' then
    return jsonb_build_object('claimed', false, 'reason', 'claimed_by_other', 'task_id', t.id,
                              'claimed_by', t.claimed_by, 'claimed_at', t.claimed_at, 'expires_at', t.claimed_at + interval '1 hour');
  end if;
  select * into i from content_plan_items where id = substring(t.key from 13)::uuid and client_id = t.client_id;
  select * into r from social_slot_readiness(t.client_id, i.planned_date, i.planned_date) x where x.plan_item_id = i.id;
  if i.id is null or not coalesce(r.ready, false) then
    return jsonb_build_object('claimed', false, 'reason', 'not_ready', 'task_id', t.id,
                              'detail', coalesce(r.reason, 'The slot this task names no longer exists.'));
  end if;
  perform set_config('compass.task_claim', 'on', true);
  update tasks set claimed_by = v_who, claimed_at = now(),
         status = case when status = 'open' then 'in_progress' else status end
   where id = t.id
  returning * into t;
  perform set_config('compass.task_claim', '', true);
  return jsonb_build_object('claimed', true, 'task_id', t.id, 'plan_item_id', i.id, 'authority_format',i.authority_format,
                            'social_account_id', r.social_account_id, 'core_list_id', r.core_list_id, 'core_list_version', r.core_list_version,
                            'claimed_by', t.claimed_by, 'claimed_at', t.claimed_at, 'expires_at', t.claimed_at + interval '1 hour');
end $function$;
drop function public.authority_new_work(uuid);
drop function public.authority_scope_upgrade();
drop table authority_work_exclusions;
