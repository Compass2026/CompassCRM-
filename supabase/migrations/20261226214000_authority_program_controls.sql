-- Review branch only. No activation, delivery, plan rewrites or provider calls.
set local lock_timeout='3s';

-- An immutable operating standard belongs to a delivery version, never a price.
create table public.authority_standards (
  code text primary key check(code ~ '^[a-z0-9_]{2,48}$'),
  delivery_id uuid not null references public.delivery_standards,
  stills integer not null check(stills between 0 and 3),
  reels integer not null check(reels between 0 and 2),
  google integer not null check(google between 0 and 5),
  blogs integer not null check(blogs between 0 and 3),
  refreshes integer not null check(refreshes between 0 and 1),
  check(stills+reels+google+blogs+refreshes>0)
);
insert into public.authority_standards
 select 'standard',id,facebook_posts-2,2,gbp_posts,blog_posts,page_refreshes from public.delivery_standards where version=3;
insert into public.authority_standards
 select 'social_only',id,3,2,5,0,0 from public.delivery_standards where version=3;
alter table public.client_authority_packages
 add column standard_code text not null default 'standard' references public.authority_standards,
 add column stopped_at timestamptz,
 add column resume_week date;

create table public.authority_program_checks (
 id uuid primary key default gen_random_uuid(),
 client_id uuid not null references public.clients,
 brand_id uuid references public.client_brand_workspaces,
 channel text not null check(channel in ('facebook','google_business','blog','web_page')),
 account_id uuid references public.social_accounts,
 verified_by uuid not null references public.team_members,
 verified_at timestamptz not null default clock_timestamp(),
 pin text not null,
 paused boolean not null default false,
 check((channel in ('facebook','google_business')) = (account_id is not null)),
 unique nulls not distinct(client_id,brand_id,channel)
);
create table public.authority_package_history (
 id bigint generated always as identity primary key,
 client_id uuid not null references public.clients,
 actor uuid not null references public.team_members,
 happened_at timestamptz not null default clock_timestamp(),
 action text not null,
 reason text not null check(length(btrim(reason)) between 6 and 500),
 before_state jsonb, after_state jsonb
);
do $private$
declare t text;
begin
 foreach t in array array['authority_standards','authority_program_checks','authority_package_history'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
   execute format('grant select on public.%I to authenticated',t);
   execute format('create policy authority_read on public.%I for select to authenticated using ((select public.is_team()))',t);
 end loop;
end $private$;
grant select(stopped_at,resume_week,standard_code) on public.client_authority_packages to service_role;

create or replace function public.authority_new_work(cid uuid) returns boolean
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
 select exists(select from public.client_authority_packages p join public.clients c on c.id=p.client_id
  where p.client_id=cid and p.paused_at is null and p.stopped_at is null and c.service_scope='full'
  and not exists(select from public.authority_work_exclusions e where e.client_id=cid))
$$;

-- The evidence covers the actual site, Page or listing. A new brand never
-- inherits another brand's sign-off, even if the destination is shared.
create function public.authority_program_pin(cid uuid,bid uuid,ch text,aid uuid) returns text
language sql stable set search_path=public,pg_temp as $$
 select social_post_hash(jsonb_build_array(c.id,bid,ch,coalesce(b.website_url,c.website_url),
   b.blog_site_id,b.version,b.status,a.id,a.platform,a.publish_page_id,a.publish_account_id,
   (select jsonb_agg(jsonb_build_array(l.id,l.identity_version,l.status) order by l.id)
    from citation_locations l where l.client_id=cid and l.brand_workspace_id is not distinct from bid
     and ch='google_business')))
 from clients c left join client_brand_workspaces b on b.client_id=c.id and b.id=bid
 left join social_accounts a on a.client_id=c.id and a.id=aid
 where c.id=cid and (bid is null or b.id is not null) and (aid is null or a.id is not null)
$$;

create function public.authority_program_issue(cid uuid,bid uuid,ch text,aid uuid,delivery boolean default false)
returns text language plpgsql stable set search_path=public,pg_temp as $$
declare q authority_program_checks; brand client_brand_workspaces; a social_accounts;
begin
 if not exists(select from authority_rollout r join clients c on c.id=cid
    join client_authority_packages p on p.client_id=c.id
    where r.enabled and (r.all_eligible or cid=any(r.pilot_clients)) and not(cid=any(r.excluded_clients))
      and c.status in ('active','launching') and c.service_scope='full' and p.stopped_at is null
      and not exists(select from authority_work_exclusions where client_id=cid))
 then return 'Authority delivery is held.'; end if;
 if not delivery and not authority_new_work(cid) then return 'New work is paused.'; end if;
 if exists(select from content_delegation_exclusions e where e.client_id=cid and e.removed_at is null
      and (e.channel is null or e.channel::text=ch)) then return 'Channel excluded.'; end if;
 if bid is null then
   if exists(select from client_brand_workspaces where client_id=cid)
      or not exists(select from brand_boards where client_id=cid and status='approved') then return 'Verify this brand.'; end if;
 else
   select * into brand from client_brand_workspaces where client_id=cid and id=bid and status='approved';
   if not found then return 'Brand approval required.'; end if;
   if ch='facebook' and brand.facebook_account_id is null then return 'Connect this brand’s Facebook Page.'; end if;
 end if;
 if not exists(select from core_keyword_lists where client_id=cid and brand_workspace_id is not distinct from bid and status='approved')
    then return 'Approve the program keyword list.'; end if;
 select * into q from authority_program_checks where client_id=cid and brand_id is not distinct from bid and channel=ch;
 if not found or q.account_id is distinct from aid or q.pin is distinct from authority_program_pin(cid,bid,ch,aid)
    then return 'Verify this program and destination.'; end if;
 if not delivery and q.paused then return 'Program paused.'; end if;
 if ch in ('facebook','google_business') then
   select * into a from social_accounts where client_id=cid and id=aid and platform::text=ch
     and publish_provider='zernio' and publish_enabled and publish_verified_at is not null
     and publish_health->>'status'='healthy' and nullif(publish_page_id,'') is not null and nullif(publish_account_id,'') is not null;
   if not found or (ch='facebook' and bid is not null and brand.facebook_account_id is distinct from aid)
      then return 'Reconnect the exact verified destination.'; end if;
   if ch='google_business' and not exists(select from publisher_client_transports where client_id=cid and gbp_transport='zernio')
     then return 'Verify Google transport.'; end if;
 end if;
 return null;
end $$;

-- Each disabled service or reduced quota limits its own channel. Never infer
-- an increased quota from a missing or unrecognized service.
create function public.authority_limit(cid uuid,ch text) returns integer
language plpgsql stable set search_path=public,pg_temp as $$
declare s authority_standards; k text; flags text[]; n int; v record; found_key boolean:=false;
begin
 select x.* into s from client_authority_packages p join authority_standards x on x.code=p.standard_code
   join delivery_standards d on d.id=x.delivery_id and d.version=3 where p.client_id=cid;
 if not found then return 0; end if;
 case ch
 when 'facebook' then k:='social_posts'; flags:=array['social']; n:=s.stills+s.reels;
 when 'google_business' then k:='gbp_posts'; flags:=array['gbp']; n:=s.google;
 when 'blog' then k:='blog_posts'; flags:=array['seo','website']; n:=s.blogs;
 when 'web_page' then k:='website_refreshes'; flags:=array['seo','website']; n:=s.refreshes;
 else return 0;
 end case;
 for v in select * from public.client_entitlements_for(cid) where service_key=k or service_key=any(flags) loop
   if v.service_key=k then found_key:=true; end if;
   if v.source is distinct from 'none' then
     if v.enabled is not true then return 0; end if;
     if v.service_key=k then n:=least(n,coalesce(v.quantity,0)); end if;
   end if;
 end loop;
 return case when found_key then n else 0 end;
end $$;

create or replace function public.authority_eligible(cid uuid) returns boolean
language sql stable set search_path=public,pg_temp as $$
 select authority_new_work(cid) and exists(
  select from authority_program_checks v where v.client_id=cid
   and authority_limit(cid,v.channel)>0 and authority_program_issue(cid,v.brand_id,v.channel,v.account_id) is null)
$$;
revoke all on function public.authority_program_pin(uuid,uuid,text,uuid),
 public.authority_program_issue(uuid,uuid,text,uuid,boolean), public.authority_limit(uuid,text)
 from public,anon,authenticated,service_role;

-- The only interactive write path. Authenticate inside the RPC, serialize
-- changes for the client and reject stale forms. No external delivery calls.
create function public.authority_admin(cid uuid,op text,reason text,args jsonb) returns bigint
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor_id uuid:=task_actor(); prior jsonb; changed jsonb; rev bigint; key text;
 b uuid:=(args->>'brand')::uuid; ch text:=args->>'channel'; a uuid:=(args->>'account')::uuid;
begin
 if post_caller_is_human() is not true or is_team_admin() is not true or actor_id is null
   then raise exception 'Human admin required' using errcode='42501'; end if;
 if length(btrim(coalesce(reason,''))) not between 6 and 500 then raise exception 'Explain the change in 6 to 500 characters.'; end if;
 perform 1 from clients where id=cid and service_scope='full' for update;
 if not found or exists(select from authority_work_exclusions where client_id=cid)
    then raise exception 'Outside managed service scope.'; end if;
 select coalesce(max(id),0) into rev from authority_package_history where client_id=cid;
 if rev is distinct from (args->>'revision')::bigint then raise exception 'Package changed. Reload before deciding.'; end if;
 select to_jsonb(p) into prior from client_authority_packages p where client_id=cid for update;
 if prior is null and op<>'assign' then raise exception 'Assign a package first.'; end if;
 case op
 when 'assign','exception' then
   key:=args->>'code';
   if op='exception' then
     key:='custom_'||replace(gen_random_uuid()::text,'-','');
     insert into authority_standards select key,id,(args->>'stills')::int,(args->>'reels')::int,
       (args->>'google')::int,(args->>'blogs')::int,(args->>'refreshes')::int from delivery_standards where version=3;
   elsif key is null or key not in ('standard','social_only') then raise exception 'Select a standard.'; end if;
   insert into client_authority_packages(client_id,standard_code,source,source_ref)
    values(cid,key,'onboarding',btrim(reason))
    on conflict(client_id) do update set standard_code=excluded.standard_code;
 when 'pause' then
   update client_authority_packages set paused_at=now() where client_id=cid and paused_at is null;
 when 'resume' then
   update client_authority_packages set paused_at=null,resume_week=delivery_week_start(delivery_today())+7
     where client_id=cid and paused_at is not null and stopped_at is null;
 when 'stop' then
   update client_authority_packages set stopped_at=now(),paused_at=coalesce(paused_at,now())
     where client_id=cid and stopped_at is null;
   perform authority_task(cid,'stop','Emergency stop. Check external deliveries',
     'Confirm outstanding provider bookings and already claimed work manually. No provider booking was changed.',delivery_today());
 when 'clear_stop' then
   update client_authority_packages set stopped_at=null where client_id=cid and stopped_at is not null;
 when 'verify','pause_program','resume_program' then
   if b is null and exists(select from client_brand_workspaces where client_id=cid) or b is not null
      and not exists(select from client_brand_workspaces where id=b and client_id=cid and status='approved')
      then raise exception 'Choose an approved program.'; end if;
   select to_jsonb(q) into prior from authority_program_checks q where client_id=cid and brand_id is not distinct from b and channel=ch;
   if op='verify' then
     if ch in ('facebook','google_business') and not exists(select from social_accounts x where x.id=a and x.client_id=cid
       and x.platform::text=ch and x.publish_provider='zernio' and x.publish_verified_at is not null and x.publish_page_id is not null
       and (ch<>'facebook' or b is null or exists(select from client_brand_workspaces where id=b and facebook_account_id=a)))
       then raise exception 'Verify the exact destination for this program first.'; end if;
     insert into authority_program_checks(client_id,brand_id,channel,account_id,verified_by,pin)
      values(cid,b,ch,a,actor_id,authority_program_pin(cid,b,ch,a))
      on conflict(client_id,brand_id,channel) do update set account_id=excluded.account_id,verified_by=actor_id,
       verified_at=clock_timestamp(),pin=excluded.pin;
   else
     update authority_program_checks set paused=(op='pause_program')
      where client_id=cid and brand_id is not distinct from b and channel=ch;
     if not found then raise exception 'No verified program to change.'; end if;
   end if;
   select to_jsonb(q) into changed from authority_program_checks q where client_id=cid and brand_id is not distinct from b and channel=ch;
 else raise exception 'Unknown package operation.';
 end case;
 if changed is null then select to_jsonb(p) into changed from client_authority_packages p where client_id=cid; end if;
 if changed is not distinct from prior then raise exception 'No change. Check pause and emergency status.'; end if;
 insert into authority_package_history(client_id,actor,action,reason,before_state,after_state)
  values(cid,actor_id,op,btrim(reason),prior,changed) returning id into rev;
 return rev;
end $$;
revoke all on function public.authority_admin(uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.authority_admin(uuid,text,text,jsonb) to authenticated;

-- Apply the common new-work gate before taking a claim or writing a task.
do $workers$
declare x record; body text; anchor text:=E'\nbegin\n';
begin
 for x in select * from (values
   ('authority_draft_claim(uuid,text)','(select client_id from public.tasks where id=p_task_id)'),
   ('content_draft_claim(uuid,text)','(select client_id from public.content_drafts where id=p_draft_id)'),
   ('queue_standard_blog_tasks(uuid,date)','p_client_id'),
   ('queue_standard_blog_tasks_site(uuid,uuid,date,date)','p_client_id'),
   ('queue_standard_social_tasks(uuid,date)','p_client_id'),
   ('authority_queue_social(uuid,date)','p_client_id')
 ) as entries(sig,cid) loop
   body:=pg_get_functiondef(('public.'||x.sig)::regprocedure);
   if strpos(body,anchor)=0 then raise exception 'Check worker %',x.sig; end if;
   execute overlay(body placing anchor||format('  if %1$s is not null and not public.authority_new_work(%1$s) then ',x.cid)
     ||case when x.sig like '%claim%' then 'raise exception ''New work blocked by package pause, exclusion or missing package'';'
       else 'raise notice ''New work blocked by package pause, exclusion or missing package''; return 0;' end
     ||' end if;'||chr(10) from strpos(body,anchor) for length(anchor));
 end loop;
end $workers$;
