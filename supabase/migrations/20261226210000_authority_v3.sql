-- Forward-only rollout. The switch starts off. No retroactive slot edits.
insert into delivery_standards(version,cadence,blog_posts,facebook_posts,gbp_posts,page_refreshes,
 gbp_daily_location_cap,exclusions,exclusion_reason,review_trigger,source_ref,decided_by,decided_at)
select 3,'weekly',3,5,5,1,1,exclusions,exclusion_reason,
 'Review when the day, format, posting time or approval policy changes.',
 'Compass winter delivery standard, Facebook still M/W/F and Reel Tu/Th, weekday GBP still, 10 America/Chicago.',
 'Tom','2026-12-26 America/Chicago' from delivery_standards where version=2;

create table authority_rollout (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 starts date not null default '2027-03-01' check(extract(isodow from starts)=1),
 pilot_clients uuid[] not null default '{}',
 excluded_clients uuid[] not null default '{}',
 all_eligible boolean not null default false,
 approver uuid references team_members(id),
 check(not enabled or approver is not null)
);
-- Preserve the separate owner sign-off for Logic until explicitly released.
insert into authority_rollout(excluded_clients)
select coalesce(array_agg(id),'{}') from clients where id='70211d71-d9f4-46ab-abe2-ef39c41591fb';
alter table authority_rollout enable row level security;
revoke all on authority_rollout from public,anon,authenticated,service_role;
grant select on authority_rollout to authenticated;
create policy authority_rollout_read on authority_rollout for select to authenticated using ((select is_team()));

create function authority_eligible(cid uuid) returns boolean
language sql stable set search_path=public,pg_temp as $$
 select exists(select 1 from clients c cross join authority_rollout r where c.id=cid
   and r.enabled and (r.all_eligible or cid=any(r.pilot_clients)) and not (cid=any(r.excluded_clients))
   and c.status in ('active','launching') and c.service_scope='full'
   and not exists(select from content_delegation_exclusions x where x.client_id=c.id and x.removed_at is null
      and (x.channel is null or x.channel in ('facebook','google_business')))
   and (select count(distinct e.service_key) from client_entitlements e where e.client_id=c.id and e.enabled
        and e.service_key in ('social_posts','gbp_posts','blog_posts'))=3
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
$$;
revoke all on function authority_eligible(uuid) from public,anon,authenticated,service_role;

alter table content_plan_items add column authority_format text check(authority_format in ('reel','facebook_still','gbp_still'));
create function authority_format_for(ch text, d date) returns text
language sql immutable strict set search_path=pg_catalog as $$
 select case when extract(isodow from d)>5 then null
             when ch='google_business' then 'gbp_still'
             when ch='facebook' and extract(isodow from d) in (2,4) then 'reel'
             when ch='facebook' then 'facebook_still' end
$$;
revoke all on function authority_format_for(text,date) from public,anon;
grant execute on function authority_format_for(text,date) to authenticated,service_role;

create function authority_slot_guard() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op<>'INSERT' and old.authority_format is not null and old.social_post_id is not null then
   if tg_op='DELETE' or (new.social_post_id,new.client_id,new.channel,new.planned_date,new.gbp_location_id,new.brand_workspace_id,new.standard_key)
    is distinct from (old.social_post_id,old.client_id,old.channel,old.planned_date,old.gbp_location_id,old.brand_workspace_id,old.standard_key) then
     if exists(select from social_posts where id=old.social_post_id and (review_status<>'draft' or authority_reel_hash is not null)) then
       raise exception 'Withdraw the post and remove any Reel before changing its slot.';
     end if;
   end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 -- Preserve every pre-existing slot, including an in-progress winter draft.
 if tg_op='INSERT' then
   new.authority_format:=null;
   if new.standard_key in ('facebook_posts','gbp_posts') and
      (client_weekly_delivery_standard(new.client_id,new.planned_date)).version=3 then
     new.authority_format:=authority_format_for(new.channel::text,new.planned_date);
     if new.authority_format is null then raise exception 'V3 requires a weekday and social channel.'; end if;
   end if;
 else
   new.authority_format:=old.authority_format;
   if old.authority_format is not null then
     if new.standard_key is distinct from old.standard_key or new.channel is distinct from old.channel
        or (client_weekly_delivery_standard(new.client_id,new.planned_date)).version is distinct from 3
        or authority_format_for(new.channel::text,new.planned_date) is null then raise exception 'Invalid V3 slot change.'; end if;
     new.authority_format:=authority_format_for(new.channel::text,new.planned_date);
   end if;
 end if;
 if new.authority_format is not null and new.social_post_id is not null and
   (tg_op='INSERT' or new.social_post_id is distinct from old.social_post_id) then
   perform 1 from social_posts where id=new.social_post_id and client_id=new.client_id and platform=new.channel
     and review_status in ('draft','in_review') and publish_status='not_scheduled' for update;
   if not found then raise exception 'A V3 slot requires a matching unscheduled draft.'; end if;
 end if;
 return new;
end $$;
revoke all on function authority_slot_guard() from public,anon,authenticated,service_role;
alter table social_posts add column authority_reel_hash text check(authority_reel_hash ~ '^[0-9a-f]{64}$');
create trigger zz_authority_slot before insert or update or delete on content_plan_items
 for each row execute function authority_slot_guard();
create unique index authority_slot_day on content_plan_items(client_id,coalesce(brand_workspace_id,'00000000-0000-0000-0000-000000000000'),channel,planned_date)
 where authority_format is not null and retired_at is null;
create unique index authority_slot_post on content_plan_items(social_post_id) where authority_format is not null;

-- Keep existing claim, eligibility and deduplication logic. Give the worker
-- format-specific instructions, including the unchanged slot and core IDs.
do $patch$
declare d text:=pg_get_functiondef('queue_standard_social_tasks(uuid,date)'::regprocedure);
 a text:=$a$|| ' (monthly delivery standard). Draft one post for ' || unit$a$;
begin
 if strpos(d,a)=0 then raise exception 'Review the social worker contract before migration'; end if;
 d:=replace(d,a,$b$|| coalesce((select ' V3 ' || i.authority_format || ' at 10:00 America/Chicago. '
      || case i.authority_format
       when 'reel' then 'Prepare a vertical Reel (aim for 15 to 30 seconds, allow approved 3 to 60 second edits) with a hook, brand motion, cleared sound and CTA. Leave still assets empty and set no_image_reason to Reel pending upload.'
       when 'gbp_still' then 'Use a local keyword, verified location, service CTA and one JPEG or PNG.'
       else 'Use a campaign-led Facebook caption, CTA and one still.' end
      || ' Coordinate the weekly campaign across channels. Prefer approved client photos. Never imply editorial imagery is client work. Stop for review.'
      from content_plan_items i where i.id=s.plan_item_id and i.authority_format is not null),'')
      || ' Draft one post for ' || unit$b$);
-- Guard both the normal beat and the longer lead time. Unlinked legacy
 -- posts can still occupy a day, even when a slot has no social_post_id.
 if strpos(d,'    if s.task_id is not null or not s.ready then')=0 then raise exception 'Review social task guard'; end if;
 d:=replace(d,'    if s.task_id is not null or not s.ready then',$g$
    if exists(select from content_plan_items i where i.id=s.plan_item_id and i.authority_format is not null)
      and (not authority_eligible(p_client_id) or exists(select from social_posts p
        where p.client_id=p_client_id and p.social_account_id=s.social_account_id
          and p.publish_status in ('scheduled','publishing','published')
          and (coalesce(p.published_at,p.scheduled_at) at time zone 'America/Chicago')::date=s.planned_date))
    then continue; end if;
    if s.task_id is not null or not s.ready then$g$);
 execute d;
 -- Only the extra 45-day run uses the scoped overload. The original worker
 -- retains its normal entry point and legacy schedule.
 if strpos(d,'for s in select * from social_slot_readiness(p_client_id, week, p_through) loop')=0 then
   raise exception 'Social worker selection changed';
 end if;
 d:=replace(d,'public.queue_standard_social_tasks(p_client_id uuid, p_through date)',
             'public.authority_queue_social(p_client_id uuid, p_through date)');
 if strpos(d,'public.authority_queue_social(')=0 then raise exception 'Unknown queue signature'; end if;
 execute replace(d,'for s in select * from social_slot_readiness(p_client_id, week, p_through) loop',
   'for s in select r.* from social_slot_readiness(p_client_id, delivery_today(), p_through) r
    join content_plan_items i on i.id=r.plan_item_id where i.authority_format is not null
    and i.retired_at is null and i.hold is null and r.task_id is null loop');
end $patch$;
revoke all on function authority_queue_social(uuid,date) from public,anon,authenticated,service_role;

-- Private uploads are immutable for team users. The publisher rehashes bytes
-- against the signed-off digest, independent of Storage metadata.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('authority-reels','authority-reels',false,25165824,array['video/mp4']);
create policy authority_video_read on storage.objects for select to authenticated
 using(bucket_id='authority-reels' and (select is_team()));
create policy authority_video_insert on storage.objects for insert to authenticated
 with check(bucket_id='authority-reels' and (select is_team()) and
   name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9]{64}[.]mp4$'
   and exists(select 1 from social_posts p join content_plan_items i on i.social_post_id=p.id
      where p.client_id::text=split_part(name,'/',1) and p.id::text=split_part(name,'/',2)
       and i.authority_format='reel' and p.review_status in ('draft','in_review','rejected') and p.platform='facebook'));

-- Preserve snapshot bytes for all legacy posts. Include video in rejection history.
do $patch$
declare d text;
begin
 d:=pg_get_functiondef('social_post_snapshot(social_posts)'::regprocedure);
 if strpos(d,'select jsonb_build_object(')=0 then raise exception 'Snapshot changed'; end if;
 execute regexp_replace(d,'select jsonb_build_object\(', $b$select
   coalesce((select jsonb_build_object('authority_day',i.planned_date) from content_plan_items i
     where i.social_post_id=p.id and i.authority_format is not null),'{}'::jsonb) ||
   case when p.authority_reel_hash is null then '{}'::jsonb else jsonb_build_object('reel',jsonb_build_object(
    'id',p.id,'storage_path',p.client_id||'/'||p.id||'/'||p.authority_reel_hash||'.mp4','content_hash',p.authority_reel_hash)) end
   || jsonb_build_object($b$);
 d:=pg_get_functiondef('social_posts_creative_guard()'::regprocedure);
 if strpos(d,'v_media := exists')=0 then raise exception 'Creative guard changed'; end if;
 execute replace(d,'v_media := exists','v_media := new.authority_reel_hash is not null or exists');
 d:=pg_get_functiondef('social_post_media_fingerprint(uuid)'::regprocedure);
 if strpos(d,'select coalesce(md5')=0 then raise exception 'Fingerprint changed'; end if;
 execute replace(d,'select coalesce(md5','select coalesce((select authority_reel_hash from social_posts where id=p_post),'''') || coalesce(md5');
d:=pg_get_functiondef('review_queue(uuid)'::regprocedure);
 if strpos(d,'p.publish_attempts, p.no_image_reason,')=0 then raise exception 'Review queue changed'; end if;
 execute replace(d,'p.publish_attempts, p.no_image_reason,',
   'p.publish_attempts, p.no_image_reason, (select ai.authority_format from content_plan_items ai where ai.social_post_id=p.id and ai.authority_format is not null) as authority_format,');
 d:=pg_get_functiondef('social_slot_claim(uuid,text)'::regprocedure);
 if strpos(d,'''plan_item_id'', i.id,')=0 then raise exception 'Slot claim changed'; end if;
 execute replace(d,'''plan_item_id'', i.id,','''plan_item_id'', i.id, ''authority_format'',i.authority_format,');
end $patch$;

-- QA is attached to the exact reviewed content, location and slot. Edits,
-- resubmission, keyword changes and account rebindings invalidate the grade.
create table authority_quality (
 id uuid primary key default gen_random_uuid(), post_id uuid not null references social_posts on delete cascade,
 fingerprint text not null, score int not null check(score between 0 and 100),
 evidence text not null check(length(btrim(evidence)) between 6 and 1000),
 checked_by uuid not null references team_members, checked_at timestamptz not null default clock_timestamp()
);
create index authority_quality_recent on authority_quality(post_id,checked_at desc);
alter table authority_quality enable row level security;
revoke all on authority_quality from public,anon,authenticated,service_role;
grant select on authority_quality to authenticated;
create policy authority_quality_read on authority_quality for select to authenticated using ((select is_team()));

create function authority_pin(i content_plan_items,p social_posts) returns text
language sql stable set search_path=public,pg_temp as $$
 select social_post_hash(jsonb_build_array(i.id,i.planned_date,i.authority_format,i.brand_workspace_id,
   i.gbp_location_id,i.topic,i.target_url,p.id,p.submitted_at,p.keyword_id,
   (select keyword from keywords where id=p.keyword_id),content_social_destination(p),social_post_snapshot(p)))
$$;
revoke all on function authority_pin(content_plan_items,social_posts) from public,anon,authenticated,service_role;

create function authority_problem(i content_plan_items,p social_posts) returns text
language plpgsql stable set search_path=public,pg_temp as $$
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
end $$;
revoke all on function authority_problem(content_plan_items,social_posts) from public,anon,authenticated,service_role;

create function authority_post_guard() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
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
end $$;
revoke all on function authority_post_guard() from public,anon,authenticated,service_role;
create trigger zz_authority_post before insert or update on social_posts for each row execute function authority_post_guard();

create function authority_calendar(p_client uuid,p_from date) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not is_team() or not post_caller_is_human() then raise exception 'Team only' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',i.id,'day',i.planned_date,'format',i.authority_format,'brand',w.name,'topic',i.topic,
   'post',p.id,'caption',p.copy,'keyword',k.keyword,'intent',p.search_intent,'service',s.name,
   'cta',p.cta_type,'url',p.cta_url,'target',i.target_url,'account',content_social_destination(p),
   'review',p.review_status,'delivery',p.publish_status,'feedback',p.review_note,
   'live',p.published_url,'external',p.external_post_id,'error',p.error,
   'scheduled',p.scheduled_at,'media',case when p.id is not null then social_post_snapshot(p) end,
   'issue',case when p.publish_status in ('published','scheduled','publishing','failed') then p.error
                when p.id is null then coalesce(i.hold_reason,r.reason,'Needs a linked draft.') else authority_problem(i,p) end,
   'pin',x.pin,'grade',case when q.fingerprint=x.pin then q.score end,'evidence',case when q.fingerprint=x.pin then q.evidence end,
   'check_id',q.id,'publish_at',(i.planned_date+time '10:00') at time zone 'America/Chicago'
 ) order by i.planned_date,w.name,i.channel),'[]'::jsonb) into result
 from content_plan_items i left join client_brand_workspaces w on w.id=i.brand_workspace_id
 left join social_posts p on p.id=i.social_post_id and p.client_id=i.client_id
 left join services s on s.id=p.service_id left join keywords k on k.id=p.keyword_id
 left join social_slot_readiness(p_client,p_from,p_from+62) r on r.plan_item_id=i.id
 left join lateral (select case when p.id is not null then authority_pin(i,p) end pin) x on true
 left join lateral (select * from authority_quality where post_id=p.id order by checked_at desc limit 1) q on true
 where i.client_id=p_client and i.authority_format is not null and i.retired_at is null and i.planned_date between p_from and p_from+62;
 return jsonb_build_object('rows',result,'eligible',authority_eligible(p_client),
   'owner',exists(select from authority_rollout where approver=task_actor()),
   'enabled',(select enabled from authority_rollout),'start',(select starts from authority_rollout));
end $$;
revoke all on function authority_calendar(uuid,date) from public,anon,authenticated,service_role;
grant execute on function authority_calendar(uuid,date) to authenticated;

-- All items succeed or the transaction rolls back. No provider calls.
create function authority_batch(p_client uuid,p_action text,p_items jsonb) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare e jsonb; i content_plan_items; p social_posts; problem text; n integer:=0; digest text; checked uuid;
begin
 if not is_team() or not post_caller_is_human() then raise exception 'Team only' using errcode='42501'; end if;
 if p_action is null or p_action not in ('grade','attach','approve','schedule','reject') or
   jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100
   or (select count(distinct j->>'id') from jsonb_array_elements(p_items) j)<>jsonb_array_length(p_items)
 then raise exception 'Choose 1 to 100 distinct slots and one action.'; end if;
 for e in select value from jsonb_array_elements(p_items) order by value->>'id' loop
   select * into strict i from content_plan_items where id=(e->>'id')::uuid and client_id=p_client
      and authority_format is not null and retired_at is null for update;
   select * into strict p from social_posts where id=i.social_post_id and client_id=p_client for update;
   perform 1 from social_accounts where id=p.social_account_id for update;
   select id into checked from authority_quality where post_id=p.id order by checked_at desc limit 1;
   if p.publish_status<>'not_scheduled' or authority_pin(i,p) is distinct from e->>'pin'
     or checked is distinct from (e->>'check_id')::uuid then raise exception 'Calendar changed. Reload before deciding.'; end if;
   if p_action='attach' then
     digest:=e->>'hash';
     if i.authority_format<>'reel' or p.review_status not in ('draft','in_review','rejected') or
       digest is null or digest !~ '^[0-9a-f]{64}$' or exists(select from post_assets where post_id=p.id) or
       not exists(select from storage.objects where bucket_id='authority-reels' and name=p.client_id||'/'||p.id||'/'||digest||'.mp4')
       then raise exception 'Use a stored MP4 and remove existing stills first.'; end if;
     if p.review_status<>'draft' then update social_posts set review_status='draft' where id=p.id; end if;
     update social_posts set authority_reel_hash=digest,no_image_reason=null where id=p.id;
     update social_posts set review_status='in_review' where id=p.id;
   elsif p_action='reject' then
     if p.review_status<>'in_review' or nullif(btrim(e->>'feedback'),'') is null or
       coalesce(e->>'category','') not in ('copy','creative','both') then raise exception 'Choose what to revise and give feedback.'; end if;
     update social_posts set review_status='rejected',review_note=e->>'feedback',rejection_category=e->>'category' where id=p.id;
   else
     problem:=authority_problem(i,p);
     if problem is not null then raise exception '%',problem; end if;
     if p_action='grade' then
       if p.review_status<>'in_review' then raise exception 'Grade a submitted draft.'; end if;
       insert into authority_quality(post_id,fingerprint,score,evidence,checked_by)
         values(p.id,e->>'pin',(e->>'score')::int,e->>'evidence',task_actor());
     elsif p_action='approve' then
       if p.review_status<>'in_review' then raise exception 'Already approved.'; end if;
       update social_posts set review_status='approved' where id=p.id;
     elsif p.review_status='approved' then
       update social_posts set publish_status='scheduled',scheduled_at=(i.planned_date+time '10:00') at time zone 'America/Chicago' where id=p.id;
     else
       perform social_post_approve_and_schedule(p.id,p.submitted_at,(i.planned_date+time '10:00') at time zone 'America/Chicago','V3 calendar');
     end if;
   end if;
   n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function authority_batch(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function authority_batch(uuid,text,jsonb) to authenticated;

-- Existing tasks remain the queue of record. Deduplicate an open alert,
-- allow another incident after the prior task has been completed.
create unique index authority_open_task on tasks(client_id,key) where key like 'authority-v3:%' and status<>'done';
create function authority_task(cid uuid,k text,title_text text,details text,due date) returns void
language sql set search_path=public,pg_temp as $$
 insert into tasks(client_id,key,title,owner,status,due_date,notes)
 values(cid,'authority-v3:'||k,left(title_text,200),'TOM','open',due,left(details,1800))
 on conflict(client_id,key) where key like 'authority-v3:%' and status<>'done' do update set notes=excluded.notes,title=excluded.title,due_date=excluded.due_date
 where excluded.key='authority-v3:error' and tasks.notes is distinct from excluded.notes
$$;
revoke all on function authority_task(uuid,text,text,text,date) from public,anon,authenticated,service_role;

create function authority_revise() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select from content_plan_items where social_post_id=new.id and authority_format is not null) then
   if new.review_status='rejected' and old.review_status='in_review' then
     perform authority_task(new.client_id,'revision:'||new.id,'Revise '||new.platform||' '||new.rejection_category,
       'Revise the existing draft '||new.id||' and resubmit for fresh review. '||new.review_note,delivery_today());
   elsif new.review_status='in_review' and old.review_status='draft' then
     update tasks set status='done',completed_at=now() where client_id=new.client_id and key='authority-v3:revision:'||new.id and status<>'done';
   end if;
 end if;
 return new;
end $$;
revoke all on function authority_revise() from public,anon,authenticated,service_role;
create trigger authority_revise after update of review_status on social_posts for each row execute function authority_revise();

-- Match only history explicitly reconciled to a Compass post. Missing
-- metrics are unknown, including when an import has not run.
create view social_history_authority_performance with (security_invoker=true) as
 select i.client_id,i.brand_workspace_id,max(w.name) as brand,date_trunc('month',i.planned_date)::date as month,i.authority_format,
   count(*) planned, count(*) filter(where p.publish_status='scheduled') scheduled,
   count(*) filter(where p.publish_status='failed') failed,
   count(*) filter(where p.publish_status='published' and p.external_post_id is not null and p.published_url is not null) verified,
   count(m.id) measured, sum(m.reach) reach,sum(m.views) views,sum(m.clicks) clicks,sum(m.impressions) impressions
 from content_plan_items i left join social_posts p on p.id=i.social_post_id and p.client_id=i.client_id
 left join client_brand_workspaces w on w.id=i.brand_workspace_id
 left join lateral (select m.* from social_history_posts h join social_history_metrics m on m.post_id=h.id and m.client_id=h.client_id
   where h.compass_post_id=p.id and h.client_id=i.client_id and h.social_account_id=p.social_account_id
   and p.publish_status='published' order by m.captured_at desc,m.id desc limit 1) m on true
 where i.authority_format is not null and i.retired_at is null and (select is_team())
 group by 1,2,4,5;
revoke all on social_history_authority_performance from public,anon,authenticated;
grant select on social_history_authority_performance to authenticated;

create function authority_run_daily() returns integer language plpgsql set search_path=public,pg_temp as $$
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
end $$;
revoke all on function authority_run_daily() from public,anon,authenticated,service_role;
select cron.schedule('authority-v3-daily','15 11 * * *','select public.authority_run_daily()');
