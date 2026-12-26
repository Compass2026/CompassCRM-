-- Rollback of 20261225190000_facebook_reels.sql. Deploy the previous
-- post-publisher and source-assets first (the publisher reads
-- publish_reels_enabled). Refuses while any Reel or MP4 measurement exists:
-- those are records; switch Reels off on the Page and fix forward instead.
do $$
begin
  if exists (select 1 from social_posts where post_type = 'reel')
     or exists (select 1 from brand_assets where content_measurement->>'content_type' = 'video/mp4')
     or exists (select 1 from social_account_publish_events where kind in ('reels_enabled', 'reels_disabled')) then
    raise exception 'facebook_reels: Reels, their videos or switch history exist; switch Reels off and fix forward' using errcode = 'restrict_violation';
  end if;
end $$;

create or replace function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare b text := pg_get_functiondef(p_fn);
begin
  if (length(b) - length(replace(b, p_old, ''))) / length(p_old) <> 1 then
    raise exception '% is not the expected definition (passage: %)', p_fn, left(p_old, 80);
  end if;
  execute replace(b, p_old, p_new);
end $$;

select pg_temp.patch('content_review_batch(uuid,text)',
$n$'content_hash', pa.content_hash, 'illustrative', a.kind = 'social_post')
                            || case when a.kind = 'video' then jsonb_build_object('video', true,
                                 'duration_ms', (a.content_measurement->>'duration_ms')::int) else '{}'::jsonb end$n$,
$o$'content_hash', pa.content_hash, 'illustrative', a.kind = 'social_post')$o$);
select pg_temp.patch('review_queue(uuid)',
$n$'width', coalesce(ba.width, ca.width), 'height', coalesce(ba.height, ca.height),
                        'mime_type', coalesce(ba.content_measurement->>'content_type', ba.mime_type, ca.mime_type),
                        'duration_ms', (ba.content_measurement->>'duration_ms')::int)$n$,
$o$'width', coalesce(ba.width, ca.width), 'height', coalesce(ba.height, ca.height))$o$);
select pg_temp.patch('content_social_publish_problems(social_posts)',
$n$  if p.post_type = 'reel' and not a.publish_reels_enabled then
    v := v || 'Reels are switched off for this Facebook Page (Settings → Publisher).'::text;
  end if;
  return v;
end $n$,
$o$  return v;
end $o$);
select pg_temp.patch('social_accounts_publish_guard()',
$n$  if new.publish_account_id is distinct from old.publish_account_id then
    new.publish_reels_enabled := false; new.publish_reels_enabled_by := null; new.publish_reels_enabled_at := null;
  end if;
  if v_flag = 'bind' and v_service then return new; end if;$n$,
$o$  if v_flag = 'bind' and v_service then return new; end if;$o$);
select pg_temp.patch('social_accounts_publish_guard()',
$n$      old.publish_health, old.publish_enabled, old.publish_enabled_by, old.publish_enabled_at,
      old.publish_reels_enabled, old.publish_reels_enabled_by, old.publish_reels_enabled_at) then$n$,
$o$      old.publish_health, old.publish_enabled, old.publish_enabled_by, old.publish_enabled_at) then$o$);
select pg_temp.patch('social_accounts_publish_guard()',
$n$      new.publish_health, new.publish_enabled, new.publish_enabled_by, new.publish_enabled_at,
      new.publish_reels_enabled, new.publish_reels_enabled_by, new.publish_reels_enabled_at)$n$,
$o$      new.publish_health, new.publish_enabled, new.publish_enabled_by, new.publish_enabled_at)$o$);
select pg_temp.patch('social_accounts_publish_guard()',
$n$or new.publish_account_name is not null
       or new.publish_reels_enabled or new.publish_reels_enabled_by is not null or new.publish_reels_enabled_at is not null then$n$,
$o$or new.publish_account_name is not null then$o$);
select pg_temp.patch('social_post_grounding_problems(social_posts)',
$n$  return v_problems || social_post_reel_problems(p);$n$,
$o$  return v_problems;$o$);
select pg_temp.patch('social_post_grounding_problems(social_posts)',
$n$if p.creative_policy = 'required' and p.post_type <> 'reel'$n$,
$o$if p.creative_policy = 'required'$o$);
select pg_temp.patch('social_post_grounding_problems(social_posts)',
$n$if p.post_type in ('standard', 'reel') and p.search_intent <> 'navigational'$n$,
$o$if p.post_type = 'standard' and p.search_intent <> 'navigational'$o$);
select pg_temp.patch('brand_asset_record_hash(jsonb)',
$n$'measured_by', coalesce(p->>'measured_by', 'source-assets'))
    || case when v_type = 'video/mp4' then jsonb_build_object('duration_ms', (p->>'duration_ms')::int,
         'video_codec', p->>'video_codec', 'audio_codec', nullif(p->>'audio_codec', '')) else '{}'::jsonb end;$n$,
$o$'measured_by', coalesce(p->>'measured_by', 'source-assets'));$o$);
select pg_temp.patch('brand_asset_record_hash(jsonb)',
$n$  if v_type = 'video/mp4' then
    if a.kind::text <> 'video' then
      raise exception 'unsupported_type: an MP4 is filed as a video' using errcode = 'check_violation';
    end if;
    if coalesce((p->>'duration_ms')::int, 0) <= 0 or nullif(p->>'video_codec', '') is null then
      raise exception 'A video measurement needs its duration and codec' using errcode = 'check_violation';
    end if;
  elsif v_type is null or v_type not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp') then$n$,
$o$  if v_type not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp') then$o$);

drop trigger social_posts_ac_reel_review on social_posts;
drop function social_posts_reel_review();
drop function publisher_set_reels_enabled(uuid, boolean, text);
drop function social_post_reel_problems(social_posts);
drop function reel_video_problems(jsonb, int, int);
alter table social_accounts
  drop constraint social_accounts_reels_facebook,
  drop column publish_reels_enabled, drop column publish_reels_enabled_by, drop column publish_reels_enabled_at;
alter table social_account_publish_events drop constraint social_account_publish_events_kind_check;
alter table social_account_publish_events add constraint social_account_publish_events_kind_check
  check (kind in ('bound', 'verified', 'enabled', 'disabled', 'unbound'));
alter table social_posts drop constraint social_posts_post_type_known;
alter table social_posts add constraint social_posts_post_type_known check (post_type in ('standard', 'offer'));
alter table social_posts drop constraint social_posts_gbp_types;
alter table social_posts add constraint social_posts_gbp_types check (post_type = 'standard' or platform::text = 'google_business');
