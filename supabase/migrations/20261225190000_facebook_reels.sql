-- Facebook Reels: one vertical MP4 per post, through the existing review gate
-- and the existing Zernio publisher (docs/zernio-publisher.md, "Facebook
-- Reels").
--
-- 1. social_posts.post_type gains `reel`, for Facebook only.
-- 2. brand_asset_record_hash records an MP4 (the source-assets function
--    measures it from its bytes): duration and codecs beside size and hash.
-- 3. Grounding: a reel needs the same topic, claims, Page and brand rules as a
--    standard Facebook post, and exactly one stored, hashed video that is a
--    vertical 9:16 H.264 MP4 of 3-90 seconds. A video on any other post is
--    refused. Nothing else about grounding changes.
-- 4. Only a signed-in teammate approves a reel, in Compass, where the video
--    plays. (Delegated approval cannot show it.)
-- 5. social_accounts.publish_reels_enabled: a per-Page switch, off everywhere,
--    turned on only by a team admin, only on a Page whose publishing is on and
--    healthy, and only once a reel for that Page is approved. A new or removed
--    binding turns it off.
-- 6. The review queue and the delegated batch say which media is a video.
--
-- social_post_snapshot is untouched: it already pins the post type, the Page
-- and the video's sha256, and every existing approval hash stays valid.
-- Apply before deploying post-publisher and source-assets. Until then the
-- deployed publisher refuses a reel as "not a standard post".

-- ── 1. The post type ────────────────────────────────────────────────────────
alter table social_posts drop constraint social_posts_post_type_known;
alter table social_posts add constraint social_posts_post_type_known check (post_type in ('standard', 'offer', 'reel'));
alter table social_posts drop constraint social_posts_gbp_types;
alter table social_posts add constraint social_posts_gbp_types check (
  (post_type <> 'offer' or platform::text = 'google_business') and (post_type <> 'reel' or platform::text = 'facebook'));

-- Replaces one passage of a live function, only when it is there exactly once.
create function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare b text := pg_get_functiondef(p_fn);
begin
  if (length(b) - length(replace(b, p_old, ''))) / length(p_old) <> 1 then
    raise exception '% is not the expected definition (passage: %)', p_fn, left(p_old, 80);
  end if;
  execute replace(b, p_old, p_new);
end $$;

-- ── 2. The measurement of a video ───────────────────────────────────────────
select pg_temp.patch('brand_asset_record_hash(jsonb)',
$o$  if v_type not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp') then$o$,
$n$  if v_type = 'video/mp4' then
    if a.kind::text <> 'video' then
      raise exception 'unsupported_type: an MP4 is filed as a video' using errcode = 'check_violation';
    end if;
    if coalesce((p->>'duration_ms')::int, 0) <= 0 or nullif(p->>'video_codec', '') is null then
      raise exception 'A video measurement needs its duration and codec' using errcode = 'check_violation';
    end if;
  elsif v_type is null or v_type not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp') then$n$);
select pg_temp.patch('brand_asset_record_hash(jsonb)',
$o$'measured_by', coalesce(p->>'measured_by', 'source-assets'));$o$,
$n$'measured_by', coalesce(p->>'measured_by', 'source-assets'))
    || case when v_type = 'video/mp4' then jsonb_build_object('duration_ms', (p->>'duration_ms')::int,
         'video_codec', p->>'video_codec', 'audio_codec', nullif(p->>'audio_codec', '')) else '{}'::jsonb end;$n$);

-- ── 3. Grounding ────────────────────────────────────────────────────────────
-- A measured video against the Reel rules. The same rules as reelVideoProblems
-- in supabase/functions/_shared/video-meta.ts.
create function reel_video_problems(m jsonb, p_width int, p_height int) returns text[]
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v text[] := '{}';
  v_ms int := (m->>'duration_ms')::int;
begin
  if m->>'content_type' is distinct from 'video/mp4' or v_ms is null or p_width is null or p_height is null then
    return array['A Reel needs an MP4 video that was measured when it was uploaded.'];
  end if;
  if coalesce((m->>'bytes')::bigint, 0) > 50 * 1024 * 1024 then v := v || 'The video is larger than 50 MB.'::text; end if;
  if abs(p_width::numeric / p_height - 0.5625) > 0.01 then
    v := v || format('A Reel is vertical 9:16; this video is %s×%s.', p_width, p_height);
  elsif p_width < 540 or p_height < 960 then
    v := v || format('A Reel is at least 540×960; this video is %s×%s.', p_width, p_height);
  end if;
  if v_ms not between 3000 and 90000 then
    v := v || format('A Reel runs 3 to 90 seconds; this video runs %s.', round(v_ms / 1000.0, 1));
  end if;
  if coalesce(m->>'video_codec', '') not in ('avc1', 'avc3') then
    v := v || format('A Reel''s video is H.264; this one is %s.', coalesce(m->>'video_codec', 'unknown'));
  end if;
  if m->>'audio_codec' is not null and m->>'audio_codec' <> 'mp4a' then
    v := v || format('A Reel''s sound is AAC; this one is %s.', m->>'audio_codec');
  end if;
  return v;
end $$;
revoke all on function reel_video_problems(jsonb, int, int) from public, anon, authenticated;

create function social_post_reel_problems(p social_posts) returns text[]
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_media int;
  a record;
begin
  if p.post_type <> 'reel' then
    if exists (select 1 from post_assets pa join brand_assets ba on ba.id = pa.brand_asset_id
               where pa.post_id = p.id and (ba.kind::text = 'video' or ba.mime_type ilike 'video/%'
                                            or ba.content_measurement->>'content_type' like 'video/%')) then
      return array['A video goes out only as a Facebook Reel; make this post a Reel or remove the video.'];
    end if;
    return '{}';
  end if;

  if p.cta_type is not null or p.cta_url is not null then
    return array['A Reel has no button; clear it.'];
  end if;
  select count(*) into v_media from post_assets where post_id = p.id;
  if v_media <> 1 then
    return array[case when v_media = 0 then 'A Reel needs its video.' else 'A Reel carries exactly one video and nothing else.' end];
  end if;
  select ba.kind::text as kind, ba.storage_path, ba.content_hash, ba.content_measurement, ba.width, ba.height,
         pa.content_hash as linked_hash
    into a
    from post_assets pa join brand_assets ba on ba.id = pa.brand_asset_id where pa.post_id = p.id;
  if not found or a.kind <> 'video' then return array['A Reel carries a video, not an image.']; end if;
  if a.storage_path is null or a.content_hash is null then
    return array['The Reel''s video is not stored and hashed; upload it on the post.'];
  end if;
  if a.linked_hash is distinct from a.content_hash then
    return array['The Reel''s video changed since it was attached; remove it and attach it again.'];
  end if;
  return reel_video_problems(a.content_measurement, a.width, a.height);
end $$;
revoke all on function social_post_reel_problems(social_posts) from public, anon, authenticated;

select pg_temp.patch('social_post_grounding_problems(social_posts)',
  $o$if p.post_type = 'standard' and p.search_intent <> 'navigational'$o$,
  $n$if p.post_type in ('standard', 'reel') and p.search_intent <> 'navigational'$n$);
-- A Reel's own video is its creative.
select pg_temp.patch('social_post_grounding_problems(social_posts)',
  $o$if p.creative_policy = 'required'$o$,
  $n$if p.creative_policy = 'required' and p.post_type <> 'reel'$n$);
select pg_temp.patch('social_post_grounding_problems(social_posts)',
  $o$  return v_problems;$o$,
  $n$  return v_problems || social_post_reel_problems(p);$n$);

-- ── 4. A person watches it before it is approved ────────────────────────────
create function social_posts_reel_review() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.post_type = 'reel' and old.review_status = 'in_review' and new.review_status = 'approved'
     and not post_caller_is_human() then
    raise exception 'reel_review: A Reel is approved in Compass by a signed-in teammate who can play its video'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
revoke all on function social_posts_reel_review() from public, anon, authenticated;
create trigger social_posts_ac_reel_review before update of review_status on social_posts
  for each row execute function social_posts_reel_review();

-- ── 5. The per-Page Reels switch ────────────────────────────────────────────
alter table social_accounts
  add column publish_reels_enabled    boolean not null default false,
  add column publish_reels_enabled_by uuid references team_members(id) on delete set null,
  add column publish_reels_enabled_at timestamptz,
  add constraint social_accounts_reels_facebook check (
    not publish_reels_enabled or (platform::text = 'facebook' and publish_account_id is not null));
comment on column social_accounts.publish_reels_enabled is
  'Whether the publisher may send Reels to this Facebook Page. Off by default; set only by publisher_set_reels_enabled.';

select pg_temp.patch('social_accounts_publish_guard()',
  $o$or new.publish_account_name is not null then$o$,
  $n$or new.publish_account_name is not null
       or new.publish_reels_enabled or new.publish_reels_enabled_by is not null or new.publish_reels_enabled_at is not null then$n$);
select pg_temp.patch('social_accounts_publish_guard()',
  $o$      new.publish_health, new.publish_enabled, new.publish_enabled_by, new.publish_enabled_at)$o$,
  $n$      new.publish_health, new.publish_enabled, new.publish_enabled_by, new.publish_enabled_at,
      new.publish_reels_enabled, new.publish_reels_enabled_by, new.publish_reels_enabled_at)$n$);
select pg_temp.patch('social_accounts_publish_guard()',
  $o$      old.publish_health, old.publish_enabled, old.publish_enabled_by, old.publish_enabled_at) then$o$,
  $n$      old.publish_health, old.publish_enabled, old.publish_enabled_by, old.publish_enabled_at,
      old.publish_reels_enabled, old.publish_reels_enabled_by, old.publish_reels_enabled_at) then$n$);
-- Another Zernio account, or none, starts with Reels off.
select pg_temp.patch('social_accounts_publish_guard()',
  $o$  if v_flag = 'bind' and v_service then return new; end if;$o$,
  $n$  if new.publish_account_id is distinct from old.publish_account_id then
    new.publish_reels_enabled := false; new.publish_reels_enabled_by := null; new.publish_reels_enabled_at := null;
  end if;
  if v_flag = 'bind' and v_service then return new; end if;$n$);

alter table social_account_publish_events drop constraint social_account_publish_events_kind_check;
alter table social_account_publish_events add constraint social_account_publish_events_kind_check
  check (kind in ('bound', 'verified', 'enabled', 'disabled', 'unbound', 'reels_enabled', 'reels_disabled'));

create function publisher_set_reels_enabled(
  p_social_account_id uuid, p_enabled boolean, p_expected_account_id text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a social_accounts;
  v_actor uuid := task_actor();
begin
  if not (post_caller_is_human() and is_team_admin()) then
    raise exception 'Only a signed-in team admin switches Reels for a Page' using errcode = 'insufficient_privilege';
  end if;
  if p_enabled is null then raise exception 'Say on or off' using errcode = 'check_violation'; end if;
  select * into a from social_accounts where id = p_social_account_id for update;
  if not found then raise exception 'No such social account' using errcode = 'no_data_found'; end if;
  if a.publish_account_id is distinct from p_expected_account_id then
    raise exception 'The binding changed since the page loaded; reload and check it' using errcode = 'check_violation';
  end if;
  if a.publish_reels_enabled = p_enabled then
    return jsonb_build_object('social_account_id', a.id, 'reels_enabled', a.publish_reels_enabled, 'changed', false);
  end if;
  if p_enabled then
    if a.platform::text <> 'facebook' or a.publish_provider is distinct from 'zernio' or a.publish_account_id is null
       or a.publish_page_id is distinct from a.external_account_id or a.publish_verified_at is null then
      raise exception 'Reels need a Facebook Page with a verified Zernio binding' using errcode = 'check_violation';
    end if;
    if not a.publish_enabled or coalesce(a.publish_health->>'status', '') <> 'healthy' then
      raise exception 'Turn on publishing for this Page and check it is healthy before turning on Reels' using errcode = 'check_violation';
    end if;
    if not exists (select 1 from social_posts p
                   where p.social_account_id = a.id and p.client_id = a.client_id and p.post_type = 'reel'
                     and p.review_status = 'approved' and p.approved_hash = social_post_hash(social_post_snapshot(p))
                     and cardinality(social_post_grounding_problems(p)) = 0) then
      raise exception 'Approve a Reel for this Page first: watch its video on the Review page, then turn Reels on' using errcode = 'check_violation';
    end if;
  end if;
  perform set_config('compass.publish_binding', 'admin', true);
  update social_accounts set
    publish_reels_enabled = p_enabled,
    publish_reels_enabled_by = case when p_enabled then v_actor end,
    publish_reels_enabled_at = case when p_enabled then now() end
  where id = a.id;
  perform set_config('compass.publish_binding', '', true);
  insert into social_account_publish_events (social_account_id, client_id, kind, actor_id, actor_kind, detail)
  values (a.id, a.client_id, case when p_enabled then 'reels_enabled' else 'reels_disabled' end, v_actor, 'team',
          jsonb_build_object('account_id', a.publish_account_id));
  return jsonb_build_object('social_account_id', a.id, 'reels_enabled', p_enabled, 'changed', true);
end $$;
revoke all on function publisher_set_reels_enabled(uuid, boolean, text) from public, anon;
grant execute on function publisher_set_reels_enabled(uuid, boolean, text) to authenticated;

-- What Review and the delegated path say would stop the publisher.
select pg_temp.patch('content_social_publish_problems(social_posts)',
  $o$  return v;
end $o$,
  $n$  if p.post_type = 'reel' and not a.publish_reels_enabled then
    v := v || 'Reels are switched off for this Facebook Page (Settings → Publisher).'::text;
  end if;
  return v;
end $n$);

-- ── 6. Which media is a video ───────────────────────────────────────────────
select pg_temp.patch('review_queue(uuid)',
  $o$'width', coalesce(ba.width, ca.width), 'height', coalesce(ba.height, ca.height))$o$,
  $n$'width', coalesce(ba.width, ca.width), 'height', coalesce(ba.height, ca.height),
                        'mime_type', coalesce(ba.content_measurement->>'content_type', ba.mime_type, ca.mime_type),
                        'duration_ms', (ba.content_measurement->>'duration_ms')::int)$n$);
select pg_temp.patch('content_review_batch(uuid,text)',
  $o$'content_hash', pa.content_hash, 'illustrative', a.kind = 'social_post')$o$,
  $n$'content_hash', pa.content_hash, 'illustrative', a.kind = 'social_post')
                            || case when a.kind = 'video' then jsonb_build_object('video', true,
                                 'duration_ms', (a.content_measurement->>'duration_ms')::int) else '{}'::jsonb end$n$);

-- ── 7. Verify ───────────────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from social_accounts where publish_reels_enabled) then
    raise exception 'facebook_reels: a Page starts with Reels on';
  end if;
  if exists (select 1 from social_posts p where p.review_status in ('in_review', 'approved')
             and cardinality(social_post_reel_problems(p)) > 0) then
    raise exception 'facebook_reels: a post already in review or approved would gain a problem';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('reel_video_problems', 'social_post_reel_problems', 'social_posts_reel_review')
               and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')))
     or has_function_privilege('anon', 'public.publisher_set_reels_enabled(uuid, boolean, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.publisher_set_reels_enabled(uuid, boolean, text)', 'execute') then
    raise exception 'facebook_reels: function grants are wrong';
  end if;
end $$;
