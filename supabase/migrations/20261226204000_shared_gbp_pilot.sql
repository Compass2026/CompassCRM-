-- Disabled until an owner-authorized manifest is separately reserved and enabled.
-- The three windows are restricted to the approved v2 site programs. No cron.
set local lock_timeout='3s';
create table public.gbp_window_pilots (
  client_id uuid primary key references public.clients,
  account_id uuid not null unique references public.social_accounts,
  location text not null unique check(location like 'locations/%'),
  provider_account text not null,
  starts date not null check(extract(isodow from starts)=1),
  approver uuid not null references public.team_members,
  approval_ref text not null check(length(btrim(approval_ref))>=10),
  enabled boolean not null default false
);
create table public.gbp_window_slots (
  item uuid primary key references public.content_plan_items,
  client_id uuid not null references public.gbp_window_pilots,
  brand uuid not null references public.client_brand_workspaces,
  local_day date not null check(extract(isodow from local_day)<=5),
  hour_ct smallint not null check(hour_ct in(8,12,16)),
  due timestamptz not null,
  caption text not null check(length(btrim(caption)) between 40 and 1500),
  topic text not null check(length(btrim(topic)) between 5 and 160),
  url text not null, keyword uuid not null references public.keywords,
  service uuid not null references public.services,
  unique(client_id,brand,local_day), unique(client_id,due), unique(client_id,keyword),
  unique(client_id,url), check(due=(local_day+make_time(hour_ct,0,0)) at time zone 'America/Chicago')
);
create unique index gbp_window_copy on public.gbp_window_slots(client_id,lower(regexp_replace(caption,'[^[:alnum:]]','','g')));
create unique index gbp_window_topic on public.gbp_window_slots(client_id,lower(regexp_replace(topic,'[^[:alnum:]]','','g')));
alter table public.gbp_window_pilots enable row level security;
alter table public.gbp_window_slots enable row level security;
revoke all on public.gbp_window_pilots,public.gbp_window_slots from public,anon,authenticated,service_role;
grant select on public.gbp_window_pilots,public.gbp_window_slots to authenticated,service_role;
create policy window_pilots_team on public.gbp_window_pilots for select to authenticated using ((select public.is_team()));
create policy window_slots_team on public.gbp_window_slots for select to authenticated using ((select public.is_team()));

-- Called only by a reviewed private transaction after calendar approval. An
-- overlap requires reconciliation, never retirement or automatic replacement.
create function public.reserve_gbp_windows(cid uuid,account uuid,first_day date,owner_id uuid,decision text,packet jsonb)
returns int language plpgsql security invoker set search_path=public,pg_temp as $$
declare a social_accounts; x record; b client_brand_workspaces; k keywords;
  svc services; slot uuid; hr int; expected text; n int:=0; m date;
  bridge boolean:=false; prior content_plan_items; adopted int:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended('shared-gbp:'||account::text,0));
  if not authority_service_in_scope(cid) or first_day<=delivery_today() or extract(isodow from first_day)<>1
     or jsonb_array_length(packet) is distinct from 66
     or (select count(*) from client_brand_workspaces where client_id=cid)<>3
     or exists(select from gbp_window_pilots where client_id=cid or account_id=account)
     then raise exception 'Expected one approved three-site pilot with 66 new weekday slots'; end if;
  select * into strict a from social_accounts where id=account and platform='google_business'
    and client_id=cid and publish_provider='zernio' and publish_verified_at is not null
    and publish_page_id=external_account_id and publish_health->>'status'='healthy'
    and delivery_gbp_locations(cid)=array[account] for share;
  for m in select first_day+j from generate_series(0,28,7) j loop
    perform pg_advisory_xact_lock(hashtextextended('delivery-plan:'||cid::text||':'||m::text,0));
    -- Only the transition Monday may precede weekly adoption. Do not change
    -- either assignment or create weekly quota for the preceding week.
    if m=first_day and m=date '2026-12-28' and client_weekly_first_week(cid)=m+7
       and (client_delivery_standard(cid,m)).version=1
       and (client_delivery_standard(cid,m+4)).version=1 then
      bridge:=true;
    elsif (client_weekly_delivery_standard(cid,m)).version is distinct from 2 then
      raise exception 'This pilot requires an existing weekly v2 assignment'; end if;
  end loop;
  -- The owner-reviewed packet must name every pristine monthly placeholder
  -- to be used, on its original site and date. All other overlaps abort.
  for prior in select * from content_plan_items where client_id=cid and channel='google_business'
      and planned_date between first_day and first_day+29 and retired_at is null order by id for update loop
    if not bridge or prior.planned_date<>first_day+2 or prior.week_start<>first_day
       or prior.standard_key is distinct from 'gbp_posts' or prior.standard_seq is distinct from 8
       or prior.updated_at is distinct from prior.created_at or prior.updated_by is not null
       or prior.created_by is not null or prior.hold is not null or prior.not_delivered_at is not null
       or prior.gbp_location_id is not null or prior.output_url is not null or prior.target_url is not null
       or prior.service_id is not null or prior.keyword_id is not null or prior.authority_opportunity_id is not null
       or prior.authority_format is not null or not delivery_v1_slot_retirable(prior.id,first_day)
       or exists(select from tasks t where t.client_id=cid and t.status<>'done'
          and (t.notes like '%'||prior.id::text||'%' or t.key like '%'||prior.id::text||'%'))
       or not exists(select from jsonb_array_elements(packet) j where j->>'reuse_item'=prior.id::text) then
      raise exception 'Reconcile existing bookings first';
    end if;
  end loop;
  if exists(select from social_posts where client_id=cid and platform='google_business'
       and ((scheduled_at at time zone 'America/Chicago')::date between first_day and first_day+29
         or (approved_publish_at at time zone 'America/Chicago')::date between first_day and first_day+29
         or publish_status='publishing')) then raise exception 'Reconcile existing bookings first'; end if;
  insert into gbp_window_pilots(client_id,account_id,location,provider_account,starts,approver,approval_ref)
    values(cid,account,a.publish_page_id,a.publish_account_id,first_day,owner_id,decision);
  for x in select * from jsonb_to_recordset(packet) r(day date,slug text,hour int,term text,topic text,caption text,url text,reuse_item uuid)
    order by day,hour loop
    hr:=case x.slug when 'safety' then 8 when 'forklift-training' then 12 when 'heavy-equipment-training' then 16 end;
    if hr is null or x.hour is distinct from hr or x.day not between first_day and first_day+29 or extract(isodow from x.day)>5 then
      raise exception 'Invalid day or division window'; end if;
    select * into strict b from client_brand_workspaces where client_id=cid and slug=x.slug and status='approved';
    select kw.* into strict k from keywords kw where kw.client_id=cid and kw.is_active and kw.keyword=x.term
      and kw.service_id=any(b.service_ids) and exists(select from core_keyword_lists l where l.brand_workspace_id=b.id
      and l.client_id=cid and l.status='approved' and kw.id=any(l.keyword_ids));
    select * into strict svc from services where id=k.service_id and client_id=cid and status='approved'
      and page_url like rtrim(b.website_url,'/')||'/%' and page_url like 'https://%';
    expected:=svc.page_url||'?utm_source=google&utm_medium=organic&utm_campaign=gbp30_'||to_char(first_day,'YYYYMMDD')
            ||'&utm_content='||x.slug||'_'||to_char(x.day,'YYYYMMDD')||'_'||hr;
    if x.url is distinct from expected or exists(select from social_posts p where p.client_id=cid and
       lower(regexp_replace(p.copy,'[^[:alnum:]]','','g'))=lower(regexp_replace(x.caption,'[^[:alnum:]]','','g'))) then
       raise exception 'Duplicate caption or unverified service link'; end if;
    if x.reuse_item is not null then
      if not bridge or x.day<>first_day+2 then raise exception 'Unexpected placeholder'; end if;
      update content_plan_items set topic=x.topic,gbp_location_id=account,service_id=k.service_id,
        keyword_id=k.id,target_url=x.url
        where id=x.reuse_item and client_id=cid and channel='google_business' and planned_date=x.day
          and brand_workspace_id=b.id and retired_at is null and delivery_v1_slot_retirable(id,first_day)
        returning id into strict slot;
      adopted:=adopted+1;
    else
    insert into content_plan_items(client_id,brand_workspace_id,week_start,planned_date,standard_key,standard_week,
      standard_month,standard_week_seq,deliverable,channel,purpose,topic,gbp_location_id,service_id,keyword_id,target_url,notes)
    values(cid,b.id,delivery_week_start(x.day),x.day,'gbp_posts',case when not bridge or x.day>=first_day+7 then delivery_week_start(x.day) end,date_trunc('month',x.day)::date,
      case when not bridge or x.day>=first_day+7 then extract(isodow from x.day)::int end,'gbp','google_business','service',x.topic,account,svc.id,k.id,x.url,
      'Shared Google pilot. Use exact approved brief and unique reviewed image. No automatic publication.')
    returning id into slot;
    end if;
    insert into gbp_window_slots values(slot,cid,b.id,x.day,hr,(x.day+make_time(hr,0,0)) at time zone 'America/Chicago',
      x.caption,x.topic,x.url,k.id,svc.id);
    n:=n+1;
  end loop;
  if bridge and adopted<>3 then raise exception 'Incomplete monthly transition'; end if;
  if n<>66 then raise exception 'Incomplete calendar'; end if;
  return n;
end $$;
revoke all on function public.reserve_gbp_windows(uuid,uuid,date,uuid,text,jsonb) from public,anon,authenticated,service_role;

-- Only team members or the service role can see a reservation. The package
-- table itself stays private to team members, including its source evidence.
create function public.gbp_window_unpaused(cid uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select (is_team() or current_setting('role',true)='service_role' or (current_setting('role',true)='none' and session_user in ('postgres','supabase_admin'))) and exists(select from client_authority_packages ap join gbp_window_pilots g using(client_id)
    where ap.client_id=cid and ap.paused_at is null and g.enabled)
$$;
revoke all on function public.gbp_window_unpaused(uuid) from public,anon,authenticated,service_role;
grant execute on function public.gbp_window_unpaused(uuid) to service_role,authenticated;

-- A dormant slot cannot be drafted. Leave every non-pilot capacity check intact.
do $patch$
declare f text:=pg_get_functiondef('public.gbp_slot_capacity_problem(uuid,uuid)'::regprocedure);
  marker text:='  std := client_weekly_delivery_standard(i.client_id, i.planned_date);';
begin
  if cardinality(string_to_array(f,marker))<>2 then raise exception 'Review capacity function'; end if;
  execute replace(f,marker,$body$
  if exists(select from public.gbp_window_slots s where s.item=i.id) then
    if exists(select from public.gbp_window_slots s join public.gbp_window_pilots p using(client_id)
       where s.item=i.id and p.enabled and s.client_id=i.client_id and s.brand=i.brand_workspace_id
       and p.account_id=p_account_id and i.gbp_location_id=p.account_id and s.local_day=i.planned_date
       and s.due>now() and public.gbp_window_unpaused(s.client_id))
       then return null; end if;
    return 'Shared GBP pilot held or changed';
  end if;
$body$||marker);
end $patch$;

-- QA is per exact post, slot, account and asset. The existing approval function
-- remains the only path used to sign and schedule. A pilot reservation grants neither.
create function public.gbp_window_grade(pid uuid,score_value int,proof text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare post social_posts; i content_plan_items; checked uuid;
begin
  if not is_team() or not post_caller_is_human() then raise exception 'Signed-in reviewer only' using errcode='42501'; end if;
  select * into strict post from social_posts where id=pid and review_status='in_review' for share;
  select pi.* into strict i from content_plan_items pi join gbp_window_slots w on w.item=pi.id
    where pi.social_post_id=pid and pi.client_id=post.client_id and pi.authority_format is null;
  insert into authority_quality(post_id,fingerprint,score,evidence,checked_by)
   values(pid,authority_pin(i,post),score_value,proof,task_actor()) returning id into checked;
  return checked;
end $$;
revoke all on function public.gbp_window_grade(uuid,int,text) from public,anon,authenticated,service_role;
grant execute on function public.gbp_window_grade(uuid,int,text) to authenticated;

create function public.gbp_window_guard() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare slot gbp_window_slots; cfg gbp_window_pilots; i content_plan_items; q authority_quality;
  image_hash text; dispatch boolean; local_date date;
begin
  if new.platform<>'google_business' then return new; end if;
  dispatch:=new.publish_status='publishing' and old.publish_status='scheduled';
  if not (dispatch or (new.review_status='approved' and old.review_status<>'approved')
      or (new.publish_status='scheduled' and (old.publish_status<>'scheduled' or new.scheduled_at is distinct from old.scheduled_at))) then
     return new;
  end if;
  select * into cfg from gbp_window_pilots where client_id=new.client_id;
  if cfg.client_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('shared-gbp:'||cfg.account_id::text,0));
  select s.* into slot from gbp_window_slots s join content_plan_items pi on pi.id=s.item
    where s.client_id=new.client_id and pi.social_post_id=new.id;
  if slot.item is null then
    local_date:=(new.scheduled_at at time zone 'America/Chicago')::date;
    if position('utm_campaign=gbp30_' in coalesce(new.cta_url,''))>0
       or (not dispatch and new.publish_status='scheduled' and exists(
          select from gbp_window_slots where client_id=cfg.client_id and local_day=local_date))
       then raise exception 'Reconcile independently booked or unlinked Google post'; end if;
    return new;
  end if;
  select * into strict i from content_plan_items where id=slot.item;
  if not cfg.enabled or not authority_service_in_scope(cfg.client_id)
    or not exists(select from client_brand_workspaces w join core_keyword_lists l on l.brand_workspace_id=w.id
      join keywords k on k.id=any(l.keyword_ids) join services svc on k.service_id=svc.id
      where w.client_id=cfg.client_id and w.id=slot.brand and w.status='approved' and l.status='approved'
        and k.id=slot.keyword and k.is_active and svc.id=slot.service and svc.status='approved'
        and svc.id=any(w.service_ids) and split_part(slot.url,'?',1)=svc.page_url)
    or (i.client_id,i.brand_workspace_id,i.gbp_location_id,i.planned_date,i.keyword_id,i.service_id,i.topic,i.target_url)
      is distinct from (cfg.client_id,slot.brand,cfg.account_id,slot.local_day,slot.keyword,slot.service,slot.topic,slot.url)
    or i.authority_format is not null or i.hold is not null or i.retired_at is not null or i.not_delivered_at is not null
    or (new.social_account_id,new.service_id,new.keyword_id,new.copy,new.cta_url)
      is distinct from (cfg.account_id,slot.service,slot.keyword,slot.caption,slot.url)
    or new.cta_type::text is distinct from 'LEARN_MORE' or new.post_type::text is distinct from 'standard'
    or not exists(select from social_accounts a join publisher_client_transports t on t.client_id=a.client_id
      where a.id=cfg.account_id and a.client_id=cfg.client_id and a.publish_enabled and a.publish_provider='zernio'
        and a.publish_verified_at is not null and a.publish_health->>'status'='healthy' and t.gbp_transport='zernio'
        and a.publish_page_id=cfg.location and a.publish_account_id=cfg.provider_account)
    then raise exception 'Shared Google pilot paused, changed or unverified'; end if;
  if not dispatch and (not post_caller_is_human() or task_actor() is distinct from cfg.approver or slot.due<=clock_timestamp())
     then raise exception 'Only the pilot owner can approve a future window'; end if;
  if new.publish_status='scheduled' and new.scheduled_at is distinct from slot.due then raise exception 'Wrong pilot time'; end if;
  if dispatch and (old.scheduled_at is distinct from slot.due or clock_timestamp()<slot.due
       or clock_timestamp()>=slot.due+interval '30 minutes') then raise exception 'Missed or early pilot window'; end if;
  select * into q from authority_quality where post_id=new.id order by checked_at desc,id desc limit 1;
  if q.score is null or q.score<85 or q.fingerprint is distinct from authority_pin(i,new)
     then raise exception 'Current media, keyword, topic, copy and destination require a grade of 85 or higher'; end if;
  select min(pa.content_hash) into image_hash from post_assets pa where pa.post_id=new.id having count(*)=1;
  if image_hash is null or image_hash!~'^[a-f0-9]{64}$' or exists(
      select from social_posts other join post_assets a on a.post_id=other.id
       where other.client_id=new.client_id and other.platform='google_business' and other.id<>new.id
       and a.content_hash=image_hash and other.review_status<>'rejected')
     then raise exception 'Need one unique image with a verified file hash'; end if;
  if exists(select from social_posts o where o.client_id=cfg.client_id and o.id<>new.id and o.platform='google_business'
       and o.publish_status in ('scheduled','publishing','published') and
       (abs(extract(epoch from coalesce(o.published_at,o.scheduled_at)-(case when dispatch and o.published_at is not null then clock_timestamp() else slot.due end)))<14400
        or (o.publish_status='publishing' and dispatch)
        or (dispatch and o.publish_status='scheduled' and o.scheduled_at<slot.due)
        or ((coalesce(o.published_at,o.scheduled_at) at time zone 'America/Chicago')::date=slot.local_day
            and not exists(select from gbp_window_slots x join content_plan_items j on x.item=j.id
                 where j.social_post_id=o.id and x.client_id=cfg.client_id and x.local_day=slot.local_day
                    and x.brand<>slot.brand and x.due=o.scheduled_at))))
     then raise exception 'Google booking conflict. Do not move the existing post.'; end if;
  return new;
end $$;
revoke all on function public.gbp_window_guard() from public,anon,authenticated,service_role;
create trigger zz_shared_google_time before update of review_status,publish_status,scheduled_at on public.social_posts
  for each row when (new.platform='google_business') execute function public.gbp_window_guard();

-- Resolve only a real approved post's window. The provider check recognizes
-- earlier Zernio receipts from this listing, never a future or unknown booking.
create function public.gbp_window_receipts(pid uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('day',s.local_day,'due',s.due,'account',g.provider_account,'location',g.location,
    'receipts',coalesce((select jsonb_agg(distinct r.provider_post_id)
        from gbp_window_slots prior join content_plan_items j on j.id=prior.item
        join social_posts o on o.id=j.social_post_id join publisher_runs r on r.post_id=o.id
       where prior.client_id=g.client_id and prior.local_day=s.local_day and prior.due<s.due
       and o.publish_status='published' and o.published_url is not null and o.external_post_id is not null
       and o.published_at<=clock_timestamp()-interval '4 hours' and o.social_account_id=g.account_id
       and r.target_location_id=g.location and r.target_account_id=g.provider_account and r.transport='zernio'
       and r.outcome in ('published','reconciled') and r.provider_post_id is not null),'[]'::jsonb))
  from gbp_window_slots s join gbp_window_pilots g using(client_id)
    join content_plan_items i on i.id=s.item join social_posts p on p.id=i.social_post_id
  where p.id=pid and g.enabled and p.social_account_id=g.account_id and g.client_id=p.client_id
    and p.review_status='approved' and p.cta_url=s.url and p.copy=s.caption and p.scheduled_at=s.due
    and p.publish_status in ('scheduled','publishing') and authority_service_in_scope(g.client_id)
    and i.hold is null and i.retired_at is null and i.not_delivered_at is null
$$;
revoke all on function public.gbp_window_receipts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.gbp_window_receipts(uuid) to service_role;
