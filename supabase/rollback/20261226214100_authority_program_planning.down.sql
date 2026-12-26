-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_check_slot(uuid)','cd873e2c76964476ddc4ff8ab6d9539f'),
  ('authority_expected(uuid,uuid,date,text)','d2b73705a77040cfec7a92a9e536725d'),
  ('authority_plan_week(uuid,date)','1d11b4565b7124d98fb2878654443453'),
  ('authority_post_guard()','19aa1559d9c55b965b4e2c7343bff613'),
  ('authority_problem(content_plan_items,social_posts)','04c39bf3631c875cf895e0d7c259db88'),
  ('authority_programs(uuid)','9e29f4e4faaa5c6d8ebf9901bfa99a71'),
  ('authority_refresh_allowed(uuid,uuid)','8696c5ce7424e64b036bf2bf5bc32903'),
  ('authority_run_daily()','093078a3c35ebaac2936420e0533f342'),
  ('authority_send_allowed(uuid,uuid)','b1ae55ee44a3bc1cab977c783716df04'),
  ('authority_task(uuid,text,text,text,date)','7dc70eae53ce4830140f55b99838c64e'),
  ('authority_week_cells(uuid,date)','e4ca6b5256e1007ee1cc6787d823703e'),
  ('content_draft_claim(uuid,text)','9aa71c24741782c3cee9f30f10d5f0f2'),
  ('content_draft_open_weekly(jsonb)','e9a46e954fd7aef48300f0d83bcaaed2'),
  ('content_draft_request(uuid,text,text)','76d28f3c230a37ef40244b7045e31f4a'),
  ('content_draft_write(jsonb)','5b541610fe0605580ad2b62823321d4d'),
  ('content_draft_write_with_hero(jsonb)','34f3ccaac08fbe2a49cfd9dc6af3d030'),
  ('delivery_week_report(uuid,date,date,date)','b1209a3f3f4d7f6b3b8f2b2e1648f9ee'),
  ('plan_delivery_month(uuid,date)','55724e579712dd6b0574b8d8082f6dee'),
  ('plan_delivery_week(uuid,date)','151237f507e496221d97ad1903bf9225'),
  ('social_slot_claim(uuid,text)','811fb7090b557f38bce43b5f1f069e7b')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
do $guard$ begin if exists(select from authority_rollout where enabled) or exists(select from content_plan_items where authority_format is not null) then raise exception 'In use. Preserve records and reconcile manually.'; end if; end $guard$;
CREATE OR REPLACE FUNCTION public.authority_post_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare i content_plan_items; issue text; q authority_quality; target_time timestamptz;
begin
 if tg_op='INSERT' then
   if new.authority_reel_hash is not null then raise exception 'Attach the Reel to a planned draft.'; end if;
   return new;
 end if;
 if new.authority_reel_hash is not distinct from old.authority_reel_hash
    and new.review_status=old.review_status and new.publish_status=old.publish_status
    and new.scheduled_at is not distinct from old.scheduled_at and new.keyword_id is not distinct from old.keyword_id then return new; end if;
 select * into i from content_plan_items where social_post_id=new.id and authority_format is not null;
 if new.authority_reel_hash is distinct from old.authority_reel_hash and
   (i.authority_format is distinct from 'reel' or new.platform<>'facebook' or old.review_status<>'draft'
    or new.review_status<>'draft' or not post_caller_is_human() or not is_team()) then
    raise exception 'Only a team member can attach video to a planned Facebook Reel draft.';
 end if;
 if new.authority_reel_hash is not null and (i.authority_format is distinct from 'reel' or new.platform<>'facebook')
   then raise exception 'Invalid Reel destination.'; end if;
 if i.id is null then return new; end if;
 if new.publish_status='publishing' and old.publish_status='scheduled'
   and (old.scheduled_at>clock_timestamp() or (clock_timestamp() at time zone 'America/Chicago')::date<>i.planned_date)
   then raise exception 'Outside the approved delivery window. Review the date before publishing.'; end if;
 if new.keyword_id is distinct from old.keyword_id and new.review_status<>'draft' then raise exception 'Withdraw before changing a keyword.'; end if;
 target_time:=(i.planned_date+time '10:00') at time zone 'America/Chicago';
 if (new.review_status='approved' and old.review_status<>'approved')
   or (new.publish_status='scheduled' and old.publish_status in ('not_scheduled','failed')) then
   if old.publish_status='failed' and post_caller_kind()='publisher' then
     if old.review_status<>'approved' or new.review_status<>'approved'
        or old.approved_hash is null or old.approved_hash is distinct from new.approved_hash
        or new.approved_hash is distinct from social_post_hash(social_post_snapshot(new))
        or new.scheduled_at is distinct from old.scheduled_at
        or new.approved_publish_at is distinct from old.approved_publish_at
        or new.approved_destination is distinct from old.approved_destination
        or new.publish_key is distinct from old.publish_key then
       raise exception 'Retry requires the same approval, content, destination and schedule.';
     end if;
   elsif not exists(select from authority_rollout where approver=task_actor()) or not post_caller_is_human() then
     raise exception 'The configured Compass owner must approve this calendar.' using errcode='42501'; end if;
   issue:=authority_problem(i,new);
   if issue is not null then raise exception '%',issue; end if;
   select * into q from authority_quality where post_id=new.id order by checked_at desc limit 1;
   if q.score is null or q.score<85 or q.fingerprint is distinct from authority_pin(i,new)
     then raise exception 'Review the current creative, destination and copy and score at least 85 first.'; end if;
   perform pg_advisory_xact_lock(hashtextextended('authority-day:'||new.social_account_id||':'||i.planned_date,0));
   if exists(select from social_posts s where s.id<>new.id and s.social_account_id=new.social_account_id
     and s.publish_status in ('scheduled','publishing','published')
     and (coalesce(s.published_at,s.scheduled_at) at time zone 'America/Chicago')::date=i.planned_date)
     then raise exception 'This destination already has a post on that date.'; end if;
 end if;
 if new.publish_status='scheduled' and new.scheduled_at is distinct from target_time
    and (old.publish_status<>'scheduled' or old.scheduled_at is distinct from new.scheduled_at)
    and post_caller_kind()<>'publisher' then raise exception 'Use the slot date at 10 AM Central.'; end if;
 if new.publish_status='publishing' and old.publish_status='scheduled' and
   (not authority_eligible(new.client_id) or i.hold is not null or i.retired_at is not null or i.not_delivered_at is not null)
 then raise exception 'Authority delivery is held.'; end if;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION public.authority_problem(i content_plan_items, p social_posts)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare issue text; media jsonb; n int;
begin
 if not authority_eligible(i.client_id) then return 'Client rollout paused or prerequisites incomplete.'; end if;
 if i.hold is not null or i.retired_at is not null or i.not_delivered_at is not null then return coalesce(i.hold_reason,'Held or closed slot.'); end if;
 if p.id is null then return 'Needs a linked draft.'; end if;
 if p.client_id<>i.client_id or p.platform is distinct from i.channel or p.social_account_id is null
    or (p.platform='google_business' and p.social_account_id is distinct from i.gbp_location_id)
    or (p.platform='facebook' and i.brand_workspace_id is not null and not exists
      (select from client_brand_workspaces where id=i.brand_workspace_id and facebook_account_id=p.social_account_id))
 then return 'Check the brand and publishing destination.'; end if;
 if exists(select from social_posts other where other.id<>p.id and other.social_account_id=p.social_account_id
    and other.publish_status in ('scheduled','publishing','published')
    and (coalesce(other.published_at,other.scheduled_at) at time zone 'America/Chicago')::date=i.planned_date)
 then return 'A Compass post already occupies this destination and date. Reconcile the original.'; end if;
 if p.keyword_id is null or p.service_id is null or p.search_intent is null then return 'Select the service, keyword and intent.'; end if;
 issue:=coalesce(core_keyword_eligibility(p.client_id,i.brand_workspace_id,p.keyword_id,p.service_id),
                 core_market_problem(p.client_id,p.social_account_id,p.keyword_id));
 if issue is not null then return issue; end if;
 if jsonb_array_length(content_edit_pending_changes(p.id))>0 then return 'A revision is pending.'; end if;
 if p.review_status<>'in_review' and p.review_status<>'approved' then return coalesce(p.review_note,'Submit for review.'); end if;
 if i.authority_format='reel' then
   if p.authority_reel_hash is null or exists(select from post_assets where post_id=p.id)
     or not exists(select from storage.objects o where bucket_id='authority-reels'
       and o.name=p.client_id||'/'||p.id||'/'||p.authority_reel_hash||'.mp4')
     then return 'Attach exactly one Reel and remove stills.'; end if;
 else
   media:=social_post_snapshot(p);
   n:=jsonb_array_length(media->'assets')+coalesce(jsonb_array_length(media->'creative'),0);
   if n<>1 or p.authority_reel_hash is not null or not exists(
     select from post_assets a left join brand_assets b on b.id=a.brand_asset_id
       left join creative_assets c on c.id=a.creative_asset_id where a.post_id=p.id
       and coalesce(a.content_hash,c.content_hash) ~ '^[0-9a-f]{64}$'
       and coalesce(b.storage_path,c.storage_path) is not null
       and (coalesce(b.mime_type,c.mime_type) in ('image/png','image/jpeg')
          or (i.authority_format='facebook_still' and coalesce(b.mime_type,c.mime_type)='image/webp')))
   then return 'Attach one verified still in a supported format.'; end if;
 end if;
 return (social_post_grounding_problems(p)||content_social_publish_problems(p))[1];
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
   previous:=opened; if not public.authority_new_work(c.id) then continue; end if;
   if not authority_eligible(c.id) then
     perform authority_task(c.id,'onboarding','Verify Authority prerequisites for '||c.name,
       'Check service scope, exclusions, approved brand and Core 50, verified publishing accounts and GBP transport. No auto-enrollment.',today);
     continue;
   end if;
   select min(x.effective_week) into first_day from client_weekly_delivery_standards x
     join delivery_standards d on d.id=x.standard_id where x.client_id=c.id and d.version=3;
   if first_day is null then
     first_day:=greatest(delivery_next_monday(cfg.starts),delivery_week_start(today)+21);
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
CREATE OR REPLACE FUNCTION public.authority_task(cid uuid, k text, title_text text, details text, due date)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
 insert into tasks(client_id,key,title,owner,status,due_date,notes)
 values(cid,'authority-v3:'||k,left(title_text,200),'TOM','open',due,left(details,1800))
 on conflict(client_id,key) where key like 'authority-v3:%' and status<>'done' do update set notes=excluded.notes,title=excluded.title,due_date=excluded.due_date
 where excluded.key='authority-v3:error' and tasks.notes is distinct from excluded.notes
$function$;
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
  if (select client_id from public.content_drafts where id=p_draft_id) is not null and not public.authority_new_work((select client_id from public.content_drafts where id=p_draft_id)) then raise exception 'New work blocked by package pause, exclusion or missing package'; end if;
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
  if (select client_id from public.tasks where id=(p->>'task_id')::uuid) is not null and not public.authority_new_work((select client_id from public.tasks where id=(p->>'task_id')::uuid)) then raise exception 'New work blocked by package pause, exclusion or missing package' using errcode='P0001'; end if;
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
  if (select client_id from public.content_plan_items where id=p_plan_item_id) is not null and not public.authority_new_work((select client_id from public.content_plan_items where id=p_plan_item_id)) then raise exception 'New work blocked by package pause, exclusion or missing package' using errcode='P0001'; end if;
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
  if (select client_id from public.content_drafts where id=(p->>'draft_id')::uuid) is not null and not public.authority_new_work((select client_id from public.content_drafts where id=(p->>'draft_id')::uuid)) then raise exception 'New work blocked by package pause, exclusion or missing package' using errcode='P0001'; end if;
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
  if (select client_id from public.content_drafts where id=(p->>'draft_id')::uuid) is not null and not public.authority_new_work((select client_id from public.content_drafts where id=(p->>'draft_id')::uuid)) then raise exception 'New work blocked by package pause, exclusion or missing package' using errcode='P0001'; end if;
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
    select cl.client_id, 'brand'::text as unit_kind, ws.id as bid, ws.name as unit_name from cl join client_brand_workspaces ws on ws.client_id = cl.client_id and ws.status='approved'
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
         case when r.deliverable = 'gbp_posts' and row_number() over (partition by r.client_id,r.w,r.deliverable order by r.bid nulls last)=1 then g.overflow end,
         greatest(r.target - r.credited - r.open_slots, 0), greatest(r.credited + r.open_slots - r.target, 0)
  from rows r left join gbp g on g.client_id = r.client_id and g.w = r.w
  order by r.client_id, case r.unit_kind when 'unattributed' then 1 else 0 end, r.unit_name, r.w, r.deliverable
$function$;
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
  if p_client_id is not null and not public.authority_new_work(p_client_id) then raise notice 'New work blocked by package pause, exclusion or missing package'; return 0; end if;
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
  for t in select * from delivery_targets(p_client_id, m) x where x.unit_kind in ('brand', 'client') and x.remaining > 0 and (x.brand_workspace_id is null or exists(select 1 from client_brand_workspaces bw where bw.id=x.brand_workspace_id and bw.status='approved'))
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
  if p_client_id is not null and not public.authority_new_work(p_client_id) then raise notice 'New work blocked by package pause, exclusion or missing package'; return 0; end if;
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
      from client_brand_workspaces x where x.client_id = p_client_id and x.status='approved'; if units is null then return 0; end if;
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
  if (select client_id from public.tasks where id=p_task_id) is not null and not public.authority_new_work((select client_id from public.tasks where id=p_task_id)) then raise exception 'New work blocked by package pause, exclusion or missing package' using errcode='P0001'; end if;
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
drop function public.authority_check_slot(uuid);
drop function public.authority_expected(uuid,uuid,date,text);
drop function public.authority_plan_week(uuid,date);
drop function public.authority_programs(uuid);
drop function public.authority_refresh_allowed(uuid,uuid);
drop function public.authority_send_allowed(uuid,uuid);
drop function public.authority_week_cells(uuid,date);
