-- Tests for 20261225190000 (Facebook Reels), run by
-- scripts/test-portal-sandbox.sh against the full replay + fixtures. Own
-- harness schema (rl) and fictional clients; `cases` is
-- tests/fixtures/reel-video-cases.json, shared with tests/video-meta.test.mjs;
-- `rollback` is the text of the rollback file.
--
--   S  shape: Facebook only, grants, every Page starts with Reels off
--   M  the source-assets session records an MP4's measurement; an MP4 filed as
--      anything but a video is refused
--   R  the Reel rules, case for case with the TypeScript ones
--   G  grounding: one stored, hashed, valid video and nothing else; videos on
--      other posts are refused; image posts gain nothing
--   A  delegated approval refuses a Reel; a signed-in teammate approves it; the
--      approval pins the type, Page and video hash
--   K  the per-Page switch: admin only, approved Reel first, cleared with the
--      binding, every change in the history
--   Q  the queue and the batch say the media is a video
--   V  changed video bytes send an approved, scheduled Reel back to review
--   X  the rollback refuses while a Reel exists and restores the definitions

\set team '00000000-0000-4000-a000-000000000001'

\o /dev/null
create schema rl;
create table rl.results (n serial, status text, name text, detail text);
grant usage on schema rl to anon, authenticated, service_role, authenticator;
grant insert, select on rl.results to anon, authenticated, service_role, authenticator;
grant usage on sequence rl.results_n_seq to anon, authenticated, service_role, authenticator;
create function rl.ok(p_name text, p_pass boolean, p_detail text default null) returns void language sql as $$
  insert into rl.results (status, name, detail) values (case when coalesce(p_pass, false) then 'pass' else 'fail' end, p_name, p_detail) $$;
create function rl.try(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return null; exception when others then return sqlstate || ': ' || sqlerrm; end $$;
create function rl.as_user(p_role text, p_sub text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when p_sub is null then json_build_object('role', p_role)::text
    else json_build_object('role', p_role, 'sub', p_sub)::text end, false);
end $$;
create function rl.id(p text) returns uuid language sql immutable as $$ select md5('rl:' || p)::uuid $$;
create function rl.h(p text) returns text language sql immutable as $$ select encode(sha256(convert_to('rl:' || p, 'utf8')), 'hex') $$;
create function rl.problems(p text) returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select social_post_grounding_problems(p) from social_posts p where p.id = rl.id($1) $$;
create function rl.publish_problems(p text) returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select content_social_publish_problems(p) from social_posts p where p.id = rl.id($1) $$;
create function rl.queue(p text) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select x from jsonb_array_elements(review_queue(rl.id('c'))) x where x->>'id' = rl.id($1)::text $$;
create function rl.batch(p text) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select x from jsonb_array_elements(content_review_batch(rl.id('c'))->'items') x where x->>'id' = rl.id($1)::text $$;
create function rl.rec(p_asset text, p_hash text, p_expected text default null, p_ms int default 15000) returns jsonb language sql stable as $$
  select jsonb_build_object('asset_id', rl.id(p_asset), 'client_id', rl.id('c'), 'storage_path', rl.id('c') || '/upload/' || p_asset || '.mp4',
    'content_hash', p_hash, 'expected_hash', p_expected, 'content_type', 'video/mp4', 'byte_size', 9000, 'width', 1080, 'height', 1920,
    'raw_width', 1080, 'raw_height', 1920, 'orientation', 1, 'duration_ms', p_ms, 'video_codec', 'avc1', 'audio_codec', 'mp4a') $$;
-- What content-approvals sends for one post.
create function rl.delegate(p text) returns text language plpgsql as $$
declare i jsonb := rl.batch(p); r jsonb;
begin
  r := content_authorization_record(jsonb_build_object('operation_id', 'rl-approve-' || p, 'client_id', rl.id('c'), 'action', 'approve',
    'items', jsonb_build_array(jsonb_build_object('channel', i->>'channel', 'id', i->>'id', 'review_hash', i->>'review_hash', 'destination', i->>'destination')),
    'instruction_text', 'Approve the post', 'channel', 'claude', 'account_email', 'sandbox-team@compassmarketing.ai',
    'executed_by', 'Claude via Executive OS', 'source_ref', '{"surface": "sandbox"}'::jsonb));
  perform content_authorization_execute((r->>'id')::uuid);
  return 'executed';
exception when others then return sqlstate || ': ' || sqlerrm;
end $$;
grant execute on all functions in schema rl to anon, authenticated, service_role, authenticator;

-- ── Fixtures ────────────────────────────────────────────────────────────────
\c - supabase_admin
insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-4000-a000-0000000000e9', 'rl-member@compassmarketing.ai', now());
insert into team_members (auth_user_id, name, email, role) values ('00000000-0000-4000-a000-0000000000e9', 'Reel Member', 'rl-member@compassmarketing.ai', 'member');
update team_members set role = 'admin' where auth_user_id = :'team';
insert into clients (id, name, city, state, status) values (rl.id('c'), 'Reel Interiors (fictional)', 'Columbia', 'MO', 'active');
insert into services (id, client_id, name, status) values (rl.id('svc'), rl.id('c'), 'Kitchen Design', 'approved');
insert into social_accounts (id, client_id, platform, external_account_id, display_name) values
  (rl.id('fb'), rl.id('c'), 'facebook', '777000111222', 'Reel Page'),
  (rl.id('fb2'), rl.id('c'), 'facebook', '777000333444', 'Second Page');
insert into brand_assets (id, client_id, kind, source, label, storage_path, mime_type) values
  (rl.id('v1'), rl.id('c'), 'video', 'upload', 'Kitchen reveal', rl.id('c') || '/upload/v1.mp4', 'video/mp4'),
  (rl.id('vlong'), rl.id('c'), 'video', 'upload', 'Too long', rl.id('c') || '/upload/vlong.mp4', 'video/mp4'),
  (rl.id('vraw'), rl.id('c'), 'video', 'upload', 'Never measured', rl.id('c') || '/upload/vraw.mp4', 'video/mp4'),
  (rl.id('misfiled'), rl.id('c'), 'photo', 'upload', 'An MP4 filed as a photo', rl.id('c') || '/upload/misfiled.mp4', 'video/mp4');
insert into brand_assets (id, client_id, kind, source, label, storage_path, mime_type, width, height, content_hash, content_hashed_at, content_measurement) values
  (rl.id('img'), rl.id('c'), 'photo', 'upload', 'Kitchen photo', rl.id('c') || '/upload/img.jpg', 'image/jpeg', 1080, 1350, rl.h('img'), now(), '{"content_type": "image/jpeg"}');
insert into storage.objects (bucket_id, name, metadata)
  select 'brand-assets', rl.id('c') || '/upload/' || k || '.mp4', '{"size": 9000, "mimetype": "video/mp4"}' from unnest(array['v1', 'vlong', 'vraw', 'misfiled']) k;
insert into social_posts (id, client_id, platform, post_type, search_intent, crm_facts_only, copy, social_account_id, service_id, creative_policy, creative_status)
  select rl.id(k), rl.id('c'), 'facebook', t, 'navigational', true, 'Reel Interiors, Columbia. ' || k, rl.id('fb'), rl.id('svc'), 'none', 'none'
  from (values ('reel', 'reel'), ('empty', 'reel'), ('withimg', 'reel'), ('long', 'reel'), ('raw', 'reel'), ('two', 'reel'), ('photo', 'standard'), ('stdvideo', 'standard')) x(k, t);

-- ── S. Shape ────────────────────────────────────────────────────────────────
do $$
begin
  perform rl.ok('S1 a Reel is a Facebook post; offers stay Business Profile posts',
    rl.try(format($q$insert into social_posts (client_id, platform, post_type, search_intent, crm_facts_only, copy) values (%L, 'google_business', 'reel', 'navigational', true, 'x')$q$, rl.id('c'))) like '23514:%gbp_types%'
    and rl.try(format($q$insert into social_posts (client_id, platform, post_type, search_intent, crm_facts_only, copy) values (%L, 'instagram', 'reel', 'navigational', true, 'x')$q$, rl.id('c'))) like '23514:%gbp_types%'
    and rl.try(format($q$insert into social_posts (client_id, platform, post_type, search_intent, crm_facts_only, copy) values (%L, 'facebook', 'offer', 'navigational', true, 'x')$q$, rl.id('c'))) like '23514:%');
  perform rl.ok('S2 every Page starts with Reels off', not exists (select 1 from social_accounts where publish_reels_enabled));
  perform rl.ok('S3 the rule helpers are nobody''s to call; the switch is a signed-in session''s',
    not has_function_privilege('authenticated', 'public.reel_video_problems(jsonb,int,int)', 'execute')
    and not has_function_privilege('authenticated', 'public.social_post_reel_problems(social_posts)', 'execute')
    and not has_function_privilege('anon', 'public.publisher_set_reels_enabled(uuid,boolean,text)', 'execute')
    and has_function_privilege('authenticated', 'public.publisher_set_reels_enabled(uuid,boolean,text)', 'execute'));
end $$;

-- ── R. The rules, shared with video-meta.ts ─────────────────────────────────
select set_config('rl.cases', :'cases', false);
do $$
declare c jsonb; got text[]; n int := 0;
begin
  for c in select * from jsonb_array_elements(current_setting('rl.cases')::jsonb) loop
    got := reel_video_problems(c->'video', (c#>>'{video,width}')::int, (c#>>'{video,height}')::int);
    perform rl.ok('R ' || (c->>'name'), to_jsonb(got) = c->'problems', got::text);
    n := n + 1;
  end loop;
  perform rl.ok('R every case ran', n >= 15, n::text);
  perform rl.ok('R an unmeasured video is refused', cardinality(reel_video_problems(null, 1080, 1920)) = 1 and cardinality(reel_video_problems('{"content_type": "video/mp4"}', 1080, 1920)) = 1);
end $$;

-- ── M. Measuring ────────────────────────────────────────────────────────────
\c - authenticator
set role service_role;
select rl.as_user('service_role', null);
do $$
declare e text;
begin
  perform brand_asset_record_hash(rl.rec('v1', rl.h('v1')));
  perform brand_asset_record_hash(rl.rec('vlong', rl.h('vlong'), null, 95000));
  perform rl.ok('M1 an MP4 is recorded with its hash, size, duration and codecs',
    (select content_hash = rl.h('v1') and width = 1080 and height = 1920 and content_measurement @> '{"content_type": "video/mp4", "duration_ms": 15000, "video_codec": "avc1", "audio_codec": "mp4a"}'
       from brand_assets where id = rl.id('v1')));
  e := rl.try(format('select brand_asset_record_hash(%L)', rl.rec('misfiled', rl.h('misfiled'))));
  perform rl.ok('M2 an MP4 filed as a photo is refused', e like '23514: unsupported_type%', e);
  e := rl.try(format('select brand_asset_record_hash(%L)', rl.rec('vraw', rl.h('vraw')) - 'duration_ms'));
  perform rl.ok('M3 a video without its duration is refused', e like '23514:%duration%', e);
  perform publisher_bind_account(rl.id('fb'), 'eeeeeeeeeeeeeeeeeeeeeee1', '777000111222', 'Reel Page', '{"status": "healthy"}');
end $$;
reset role;

-- ── G. Grounding ────────────────────────────────────────────────────────────
\c - supabase_admin
insert into post_assets (post_id, client_id, brand_asset_id, sort_order)
  select rl.id(p), rl.id('c'), rl.id(a), o from (values ('reel', 'v1', 1), ('withimg', 'img', 1), ('long', 'vlong', 1), ('raw', 'vraw', 1),
    ('two', 'v1', 1), ('two', 'img', 2), ('photo', 'img', 1), ('stdvideo', 'v1', 1)) x(p, a, o);
do $$
declare e text;
begin
  perform rl.ok('G1 a Reel with its one valid video is ready', rl.problems('reel') = '{}', rl.problems('reel')::text);
  perform rl.ok('G2 no video', rl.problems('empty') = array['A Reel needs its video.'], rl.problems('empty')::text);
  perform rl.ok('G3 an image is not a Reel', rl.problems('withimg') = array['A Reel carries a video, not an image.'], rl.problems('withimg')::text);
  perform rl.ok('G4 too long', rl.problems('long') = array['A Reel runs 3 to 90 seconds; this video runs 95.0.'], rl.problems('long')::text);
  perform rl.ok('G5 an unhashed video', rl.problems('raw')::text like '%not stored and hashed%', rl.problems('raw')::text);
  perform rl.ok('G6 exactly one item', rl.problems('two') = array['A Reel carries exactly one video and nothing else.'], rl.problems('two')::text);
  perform rl.ok('G7 a photo post gains no problem', rl.problems('photo') = '{}', rl.problems('photo')::text);
  perform rl.ok('G8 a video on an ordinary post is refused', rl.problems('stdvideo')::text like '%only as a Facebook Reel%', rl.problems('stdvideo')::text);
  update social_posts set cta_type = 'LEARN_MORE', cta_url = 'https://example.test/' where id = rl.id('reel');
  perform rl.ok('G9 a Reel has no button', rl.problems('reel') = array['A Reel has no button; clear it.'], rl.problems('reel')::text);
  update social_posts set cta_type = null, cta_url = null, search_intent = 'commercial', crm_facts_only = false, service_id = null where id = rl.id('reel');
  perform rl.ok('G10 a Reel needs its topic and a claim like any Facebook post', cardinality(rl.problems('reel')) >= 2, rl.problems('reel')::text);
  update social_posts set search_intent = 'navigational', crm_facts_only = true, service_id = rl.id('svc'), creative_policy = 'required' where id = rl.id('reel');
  perform rl.ok('G11 a client that requires graphics does not require one on a Reel', rl.problems('reel') = '{}', rl.problems('reel')::text);
  update social_posts set creative_policy = 'none' where id = rl.id('reel');
  e := rl.try(format($q$update social_posts set review_status = 'in_review' where id = %L$q$, rl.id('empty')));
  perform rl.ok('G12 a Reel without its video cannot be submitted', e like '%needs its video%', e);
  update social_posts set review_status = 'in_review' where id in (rl.id('reel'), rl.id('photo'));
end $$;

-- ── A. Approval ─────────────────────────────────────────────────────────────
\c - authenticator
set role service_role;
select rl.as_user('service_role', null);
do $$
declare e text;
begin
  perform rl.ok('Q1 the batch says it is a video and how long; a photo is unchanged',
    rl.batch('reel')#>'{images,0}' @> '{"video": true, "duration_ms": 15000}' and not (rl.batch('photo')#>'{images,0}') ? 'video', rl.batch('reel')::text);
  e := rl.delegate('photo');
  perform rl.ok('A1 delegated approval of a photo post still works', e = 'executed', e);
  e := rl.delegate('reel');
  perform rl.ok('A2 delegated approval of a Reel is refused', e like '42501: reel_review:%', e);
end $$;
reset role;
set role authenticated;
select rl.as_user('authenticated', :'team');
do $$
declare q jsonb := rl.queue('reel'); e text;
begin
  perform rl.ok('Q2 the queue says it is a video and how long', q->>'stage' = 'ready' and q->>'post_type' = 'reel'
    and q#>'{media,0}' @> '{"mime_type": "video/mp4", "duration_ms": 15000, "kind": "video"}', q::text);
  e := rl.try(format($q$select publisher_set_account_enabled(%L, true, 'eeeeeeeeeeeeeeeeeeeeeee1')$q$, rl.id('fb')));
  e := rl.try(format($q$select publisher_set_reels_enabled(%L, true, 'eeeeeeeeeeeeeeeeeeeeeee1')$q$, rl.id('fb')));
  perform rl.ok('K1 the switch waits for an approved Reel', e like '23514: Approve a Reel for this Page first%', e);
  update social_posts set review_status = 'approved' where id = rl.id('reel');
  perform rl.ok('A3 a teammate approves it; the approval pins type, Page and video hash',
    (select review_status = 'approved' and approved_snapshot->>'post_type' = 'reel' and approved_snapshot->>'social_account_id' = rl.id('fb')::text
       and jsonb_array_length(approved_snapshot->'assets') = 1 and approved_snapshot#>>'{assets,0,content_hash}' = rl.h('v1')
       and approved_hash is not null from social_posts where id = rl.id('reel')));
  perform rl.ok('A4 with Reels off the publish check says so; photos are unaffected',
    rl.publish_problems('reel')::text like '%Reels are switched off%' and rl.publish_problems('photo')::text not like '%Reels%', rl.publish_problems('reel')::text);
end $$;

-- ── K. The switch ───────────────────────────────────────────────────────────
select rl.as_user('authenticated', '00000000-0000-4000-a000-0000000000e9');
do $$ declare e text; begin
  e := rl.try(format($q$select publisher_set_reels_enabled(%L, true, 'eeeeeeeeeeeeeeeeeeeeeee1')$q$, rl.id('fb')));
  perform rl.ok('K2 a member cannot switch it', e like '42501:%', e);
end $$;
select rl.as_user('authenticated', :'team');
do $$
declare e text; r jsonb;
begin
  e := rl.try(format($q$select publisher_set_reels_enabled(%L, true, 'ffffffffffffffffffffffff')$q$, rl.id('fb')));
  perform rl.ok('K3 only against the binding the admin saw', e like '23514:%binding changed%', e);
  e := rl.try(format($q$select publisher_set_reels_enabled(%L, true, null)$q$, rl.id('fb2')));
  perform rl.ok('K4 an unbound Page is refused', e like '23514:%verified Zernio binding%', e);
  e := rl.try(format($q$update social_accounts set publish_reels_enabled = true where id = %L$q$, rl.id('fb')));
  perform rl.ok('K5 writing the row directly is refused', e like '42501:%', e);
  r := publisher_set_reels_enabled(rl.id('fb'), true, 'eeeeeeeeeeeeeeeeeeeeeee1');
  perform rl.ok('K6 the admin switches it on for this Page only; who and when are recorded',
    (r->>'changed')::boolean and (select publish_reels_enabled and publish_reels_enabled_by is not null and publish_reels_enabled_at is not null from social_accounts where id = rl.id('fb'))
    and (select count(*) from social_accounts where publish_reels_enabled) = 1 and rl.publish_problems('reel')::text not like '%Reels%', r::text);
  update social_posts set publish_status = 'scheduled', scheduled_at = now() + interval '3 days' where id = rl.id('reel');
  perform rl.ok('A5 an approved Reel is scheduled like any post', (select publish_status = 'scheduled' from social_posts where id = rl.id('reel')));
end $$;
reset role;
\c - postgres
do $$ declare e text; begin
  perform set_config('compass.publish_binding', 'admin', false);
  e := rl.try(format($q$update social_accounts set publish_reels_enabled = false where id = %L$q$, rl.id('fb')));
  perform rl.ok('K7 the worker''s SQL cannot switch it, flag or not', e like '42501:%', e);
  perform set_config('compass.publish_binding', '', false);
end $$;
\c - authenticator
set role service_role;
select rl.as_user('service_role', null);
do $$
begin
  perform publisher_bind_account(rl.id('fb'), 'eeeeeeeeeeeeeeeeeeeeeee1', '777000111222', 'Reel Page', '{"status": "healthy"}');
  perform rl.ok('K8 verifying the same account keeps the switch', (select publish_reels_enabled from social_accounts where id = rl.id('fb')));
  perform publisher_bind_account(rl.id('fb'), 'eeeeeeeeeeeeeeeeeeeeeee2', '777000111222', 'Reel Page', '{"status": "healthy"}');
  perform rl.ok('K9 another Zernio account turns Reels off', (select not publish_reels_enabled and publish_reels_enabled_by is null and publish_reels_enabled_at is null from social_accounts where id = rl.id('fb')));
end $$;
reset role;
set role authenticated;
select rl.as_user('authenticated', :'team');
do $$
begin
  perform publisher_set_account_enabled(rl.id('fb'), true, 'eeeeeeeeeeeeeeeeeeeeeee2');
  perform publisher_set_reels_enabled(rl.id('fb'), true, 'eeeeeeeeeeeeeeeeeeeeeee2');
  perform publisher_unbind_account(rl.id('fb'));
  perform rl.ok('K10 removing the binding turns Reels off', (select not publish_reels_enabled and publish_account_id is null from social_accounts where id = rl.id('fb')));
  perform rl.ok('K11 the history names each switch', (select count(*) = 2 and bool_and(actor_id is not null) from social_account_publish_events where social_account_id = rl.id('fb') and kind = 'reels_enabled'));
end $$;
reset role;

-- ── V. Changed bytes ────────────────────────────────────────────────────────
set role service_role;
select rl.as_user('service_role', null);
do $$ begin
  perform brand_asset_record_hash(rl.rec('v1', rl.h('v1-edited'), rl.h('v1')));
end $$;
reset role;
\c - supabase_admin
do $$
declare v_ok boolean;
begin
  perform rl.ok('V1 new bytes in place of the approved video are a problem', rl.problems('reel')::text like '%changed since it was attached%', rl.problems('reel')::text);
  perform recheck_social_posts(array[rl.id('reel')]);
  select review_status <> 'approved' and publish_status = 'not_scheduled' into v_ok from social_posts where id = rl.id('reel');
  perform rl.ok('V2 the recheck takes the scheduled Reel back to review', v_ok, (select review_status || '/' || publish_status from social_posts where id = rl.id('reel')));
end $$;

-- ── X. Rollback (in transactions that are undone) ───────────────────────────
select set_config('rl.rollback', :'rollback', false);
do $$ declare e text := rl.try(current_setting('rl.rollback')); begin
  perform rl.ok('X1 the rollback refuses while a Reel exists', e like '23001: facebook_reels: Reels%', e);
  perform rl.ok('X2 ...and changed nothing', to_regprocedure('public.social_post_reel_problems(social_posts)') is not null);
end $$;
begin;
set local session_replication_role = replica;
delete from post_assets where post_id in (select id from social_posts where post_type = 'reel');
delete from social_posts where post_type = 'reel';
update brand_assets set content_measurement = null where content_measurement->>'content_type' = 'video/mp4';
delete from social_account_publish_events where kind like 'reels%';
set local session_replication_role = origin;
\ir ../../rollback/20261225190000_facebook_reels.down.sql
do $$ declare f text; begin
  foreach f in array array['brand_asset_record_hash(jsonb)', 'social_post_grounding_problems(social_posts)', 'social_accounts_publish_guard()',
      'content_social_publish_problems(social_posts)', 'review_queue(uuid)', 'content_review_batch(uuid,text)'] loop
    if pg_get_functiondef(f::regprocedure) ~ 'reel|duration_ms|video/mp4' then raise exception 'X3: % not restored', f; end if;
  end loop;
end $$;
rollback;
do $$ begin perform rl.ok('X3 on a database without Reels the rollback restores every definition (undone here)', true); end $$;
\o

select status, count(*) from rl.results group by status;
select n, status, name, detail from rl.results where status <> 'pass' order by n;
do $$ begin
  if exists (select 1 from rl.results where status = 'fail') or (select count(*) from rl.results) < 55 then
    raise exception 'facebook_reels: failures above';
  end if;
end $$;
