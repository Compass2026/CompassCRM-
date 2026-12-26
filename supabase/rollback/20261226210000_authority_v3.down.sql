-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_batch(uuid,text,jsonb)','9853c7effce9694f2b93175cbf0c075b'),
  ('authority_calendar(uuid,date)','e26e5d400bd68f8f3e850d0d2f938130'),
  ('authority_eligible(uuid)','f8dbb0993b812a89e6b92916dbb60fec'),
  ('authority_format_for(text,date)','57e55af18062dc15e7573090a91940a4'),
  ('authority_pin(content_plan_items,social_posts)','05492aebecddb98267d373730a577ff1'),
  ('authority_post_guard()','9bf40e13e56582ac6e4363661d44c988'),
  ('authority_problem(content_plan_items,social_posts)','68cc70ab461950a0c6058cddb750e0c1'),
  ('authority_queue_social(uuid,date)','8b9a9b404a9bbcd1fcc20a0983d45e6e'),
  ('authority_revise()','1917b6c89d5d9a8ecbe7eab6a675a591'),
  ('authority_run_daily()','40ede2d8adb27c194fae9460127b987f'),
  ('authority_slot_guard()','096a63dccc84923b1b6ee20c2fcd63b3'),
  ('authority_task(uuid,text,text,text,date)','a5ae10ffdb1ae48f16ae0537dd89c48e'),
  ('queue_standard_social_tasks(uuid,date)','96c56dc12c5c12c7c5ce7b289e6f687b'),
  ('review_queue(uuid)','7c9e2663cdcf0705a5423202b2ecb4cc'),
  ('social_post_media_fingerprint(uuid)','0758c36a23c3f7212aeb7360f736d1eb'),
  ('social_post_snapshot(social_posts)','80d1d3f49c956e9c28abf46ac2abe0ed'),
  ('social_posts_creative_guard()','bb874997de82fec7b6ef7584b1b5813e'),
  ('social_slot_claim(uuid,text)','206ffcb56f3ddcf16c758147fa6e1fbc')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
do $guard$ begin if exists(select from authority_rollout where enabled or approver is not null)
   or exists(select from client_weekly_delivery_standards where standard_id in(select id from delivery_standards where version=3))
   or exists(select from content_plan_items where authority_format is not null)
   or exists(select from social_posts where authority_reel_hash is not null)
   or exists(select from authority_quality) or exists(select from storage.objects where bucket_id='authority-reels')
   or exists(select from tasks where key like 'authority-v3:%') then raise exception 'In use. Preserve records and reconcile manually.'; end if; end $guard$;
select cron.unschedule('authority-v3-daily');
drop view social_history_authority_performance;
drop trigger authority_revise on social_posts;
drop trigger zz_authority_post on social_posts;
drop trigger zz_authority_slot on content_plan_items;
drop index authority_open_task;
drop index authority_slot_post;
drop index authority_slot_day;
drop policy authority_video_read on storage.objects;
drop policy authority_video_insert on storage.objects;
delete from storage.buckets where id='authority-reels';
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
        || ' (monthly delivery standard). Draft one post for ' || unit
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
CREATE OR REPLACE FUNCTION public.review_queue(p_client uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not is_team() then
    raise exception 'Only the Compass team can read the review queue' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(q)::jsonb order by q.client_name, q.platform, q.submitted_at nulls last, q.id)
    from (
      select p.id, p.client_id, c.name as client_name, c.status::text as client_status, p.platform::text as platform,
             p.copy, p.cta_type, p.cta_url, p.post_type, p.search_intent,
             s.name as service_name, k.keyword,
             p.review_status, p.publish_status, p.submitted_at, p.reviewed_at, p.review_note, p.rejection_category,
             p.scheduled_at, p.approved_publish_at, p.published_at, p.published_url, p.external_post_id, p.error,
             p.publish_attempts, p.no_image_reason,
             p.social_account_id, d->>'name' as destination_name, d->>'key' as destination_key,
             p.approved_destination,
             (select min(i.planned_date) from content_plan_items i where i.social_post_id = p.id and i.retired_at is null) as planned_date,
             coalesce((
               select jsonb_agg(jsonb_build_object(
                        'kind', case when pa.creative_asset_id is not null then 'creative' else coalesce(ba.kind::text, 'photo') end,
                        'label', coalesce(ba.label, ca.alt_text),
                        'storage_path', coalesce(ba.storage_path, ca.storage_path),
                        'bucket', case when pa.creative_asset_id is not null then 'creative-assets' else 'brand-assets' end,
                        'asset_id', coalesce(pa.brand_asset_id, pa.creative_asset_id),
                        'url', ba.url, 'content_hash', coalesce(pa.content_hash, ca.content_hash),
                        'width', coalesce(ba.width, ca.width), 'height', coalesce(ba.height, ca.height))
                      order by pa.sort_order)
               from post_assets pa
               left join brand_assets ba on ba.id = pa.brand_asset_id
               left join creative_assets ca on ca.id = pa.creative_asset_id
               where pa.post_id = p.id), '[]'::jsonb) as media,
             social_post_grounding_problems(p) as grounding_problems,
             content_social_publish_problems(p) as publish_problems,
             social_post_client_hold(p.client_id) as client_hold,
             content_edit_pending_changes(p.id) as pending_changes,
             case
               when p.publish_status = 'published' then 'published'
               when p.publish_status = 'publishing' then 'publishing'
               when p.publish_status = 'failed' then 'failed'
               when p.publish_status = 'scheduled' then 'scheduled'
               when p.review_status = 'approved' then 'approved'
               when p.review_status = 'rejected' or (p.review_status = 'draft' and (p.rejected_copy_hash is not null or p.rejected_media_hash is not null)) then 'revising'
               when p.review_status = 'in_review' and (social_post_client_hold(p.client_id) is not null or p.social_account_id is null) then 'blocked'
               when p.review_status = 'in_review' and cardinality(social_post_grounding_problems(p)) = 0
                    and (exists (select 1 from post_assets pa where pa.post_id = p.id) or p.no_image_reason is not null)
                    and not exists (select 1 from content_edit_holds h where h.post_id = p.id and h.closed_at is null) then 'ready'
               when p.review_status = 'in_review' then 'needs_preparation'
               else 'draft'
             end as stage,
             (select h.note from social_post_history h where h.post_id = p.id and h.kind = 'rejected' order by h.id desc limit 1) as last_feedback,
             (select count(*) from social_post_history h where h.post_id = p.id and h.kind = 'rejected') as rejections
      from social_posts p
      join clients c on c.id = p.client_id
      left join services s on s.id = p.service_id
      left join keywords k on k.id = p.keyword_id
      left join lateral (select content_social_destination(p) as d) dd on true
      where (p_client is null or p.client_id = p_client)
        and p.platform::text in ('facebook', 'google_business')
        and (p.review_status in ('in_review', 'approved', 'rejected')
             or (p.review_status = 'draft' and (p.rejected_copy_hash is not null or p.rejected_media_hash is not null))
             or p.publish_status in ('scheduled', 'publishing', 'failed'))
        and not (p.publish_status = 'published' and p.published_at < now() - interval '14 days')
    ) q), '[]'::jsonb);
end $function$;
CREATE OR REPLACE FUNCTION public.social_post_media_fingerprint(p_post uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(md5(string_agg(
           coalesce(pa.brand_asset_id::text, '') || '/' || coalesce(pa.creative_asset_id::text, '') || '@' || coalesce(pa.content_hash, ''),
           ',' order by pa.sort_order, coalesce(pa.brand_asset_id, pa.creative_asset_id))), '')
  from post_assets pa where pa.post_id = p_post
$function$;
CREATE OR REPLACE FUNCTION public.social_post_snapshot(p social_posts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'platform', p.platform::text,
    'social_account_id', p.social_account_id,
    'post_type', p.post_type,
    'search_intent', p.search_intent,
    'copy', p.copy,
    'cta_type', p.cta_type,
    'cta_url', p.cta_url,
    'crm_facts_only', p.crm_facts_only,
    'service_id', p.service_id,
    'claims', coalesce((
      select jsonb_agg(jsonb_build_object('id', cl.id, 'claim', cl.claim, 'source', cl.source) order by cl.id)
      from post_claims pc join claims cl on cl.id = pc.claim_id where pc.post_id = p.id), '[]'::jsonb),
    'offer', (
      select jsonb_build_object('id', o.id, 'title', o.title, 'terms', o.terms, 'starts_on', o.starts_on, 'ends_on', o.ends_on)
      from offers o where o.id = p.offer_id),
    'assets', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'storage_path', a.storage_path, 'url', a.url,
                                          'content_hash', pa.content_hash, 'sort_order', pa.sort_order)
                       order by pa.sort_order, a.id)
      from post_assets pa join brand_assets a on a.id = pa.brand_asset_id where pa.post_id = p.id), '[]'::jsonb)
  ) || coalesce((
      select jsonb_build_object('creative', jsonb_agg(jsonb_build_object(
               'id', ca.id, 'content_hash', ca.content_hash, 'storage_path', ca.storage_path,
               'format', ca.format, 'mime_type', ca.mime_type, 'width', ca.width, 'height', ca.height,
               'size_bytes', ca.size_bytes, 'strategy', ca.strategy, 'template_id', ca.template_id,
               'template_spec_hash', ca.template_spec_hash, 'alt_text', ca.alt_text, 'overlay', ca.overlay,
               'copy_hash', pa.copy_hash, 'role', pa.role, 'sort_order', pa.sort_order)
             order by pa.sort_order, ca.id))
      from post_assets pa join creative_assets ca on ca.id = pa.creative_asset_id
      where pa.post_id = p.id
      having count(*) > 0), '{}'::jsonb)
$function$;
CREATE OR REPLACE FUNCTION public.social_posts_creative_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_human boolean := post_caller_is_human();
  v_creative boolean := creative_session_active();
  v_super boolean := drafter_caller_is_superuser();
  v_system boolean := coalesce(current_setting('compass.post_system', true), '') = 'on';
  v_has boolean;
  v_media boolean;
begin
  if tg_op = 'INSERT' then
    new.creative_policy := creative_policy_for(new.client_id, new.platform::text);
    new.creative_status := case when new.creative_policy = 'required' then 'needed' else 'none' end;
    new.creative_version := 0;
    new.rejection_category := null;
    return new;
  end if;

  if new.creative_policy is distinct from old.creative_policy then
    if not (v_human or v_super) then
      raise exception 'Only a signed-in Compass teammate changes a post''s creative policy' using errcode = 'insufficient_privilege';
    end if;
    if new.review_status <> 'draft' then
      raise exception 'The creative policy changes only while the post is a draft' using errcode = 'check_violation';
    end if;
  end if;

  if new.creative_version is distinct from old.creative_version
     and not (v_super or (v_creative and new.creative_version = old.creative_version + 1)) then
    raise exception 'Only the Creative Engine function advances the creative version' using errcode = 'insufficient_privilege';
  end if;

  if new.creative_status is distinct from old.creative_status and not v_super then
    if new.creative_status in ('rendering', 'ready', 'failed') and not v_creative then
      raise exception 'Only the Creative Engine function records rendering, ready or failed' using errcode = 'insufficient_privilege';
    end if;
    if new.creative_status = 'requested' and not (v_human or v_creative) then
      raise exception 'Only a signed-in Compass teammate requests new creative' using errcode = 'insufficient_privilege';
    end if;
    if new.creative_status in ('none', 'needed') and not (v_human or v_creative or v_system) then
      raise exception 'The worker does not move a post''s creative status' using errcode = 'insufficient_privilege';
    end if;
  end if;

  if new.copy is distinct from old.copy
     and exists (select 1 from post_assets where post_id = new.id and creative_asset_id is not null) then
    new.creative_status := case when new.creative_policy = 'none' then 'none' else 'needed' end;
  elsif new.creative_policy is distinct from old.creative_policy then
    if new.creative_policy = 'required' and new.creative_status = 'none' then new.creative_status := 'needed'; end if;
    if new.creative_policy = 'none' and new.creative_status in ('needed', 'failed') then new.creative_status := 'none'; end if;
  end if;

  if old.review_status = 'in_review' and new.review_status = 'rejected' then
    v_has := exists (select 1 from post_assets where post_id = new.id and creative_asset_id is not null);
    v_media := exists (select 1 from post_assets where post_id = new.id);
    if v_has and new.rejection_category is null then
      raise exception 'Say whether the copy, the creative or both are rejected' using errcode = 'check_violation';
    end if;
    if not v_media then
      if coalesce(new.rejection_category, 'copy') <> 'copy' then
        raise exception 'The post has no image; only its copy can be rejected' using errcode = 'check_violation';
      end if;
      new.rejection_category := 'copy';
    elsif new.rejection_category is null then
      new.rejection_category := 'copy';
    end if;
  else
    new.rejection_category := old.rejection_category;
  end if;
  return new;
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
  return jsonb_build_object('claimed', true, 'task_id', t.id, 'plan_item_id', i.id,
                            'social_account_id', r.social_account_id, 'core_list_id', r.core_list_id, 'core_list_version', r.core_list_version,
                            'claimed_by', t.claimed_by, 'claimed_at', t.claimed_at, 'expires_at', t.claimed_at + interval '1 hour');
end $function$;
drop function public.authority_batch(uuid,text,jsonb);
drop function public.authority_calendar(uuid,date);
drop function public.authority_eligible(uuid);
drop function public.authority_format_for(text,date);
drop function public.authority_pin(content_plan_items,social_posts);
drop function public.authority_post_guard();
drop function public.authority_problem(content_plan_items,social_posts);
drop function public.authority_queue_social(uuid,date);
drop function public.authority_revise();
drop function public.authority_run_daily();
drop function public.authority_slot_guard();
drop function public.authority_task(uuid,text,text,text,date);
drop table authority_quality;
drop table authority_rollout;
alter table social_posts drop column authority_reel_hash;
alter table content_plan_items drop column authority_format;
-- The immutable delivery standard remains unassigned. No trigger is disabled.
