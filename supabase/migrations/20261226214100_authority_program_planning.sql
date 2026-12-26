-- Generate only the agreed cells. Never convert an old plan item or move
-- existing work when a second location, package or program is added.
set local lock_timeout='3s';
create function public.authority_programs(cid uuid)
returns table(bid uuid,label text,ch text,aid uuid,amount int,issue text)
language sql stable set search_path=public,pg_temp as $$
 with units as (
   select id,name from client_brand_workspaces where client_id=cid and status='approved'
   union all select null::uuid,name from clients where id=cid and not exists(
       select from client_brand_workspaces where client_id=cid)
 ), limits as materialized (
   select k,authority_limit(cid,k) as n from unnest(array['facebook','google_business','blog','web_page']) k
 )
 select u.id,u.name,l.k,q.account_id,l.n,authority_program_issue(cid,u.id,l.k,q.account_id)
 from units u cross join limits l left join authority_program_checks q on q.client_id=cid
   and q.brand_id is not distinct from u.id and q.channel=l.k where l.n>0
$$;

-- Weekdays are fixed by format. Rotate over a continuous Monday index so a
-- December to January boundary cannot reset which brand gets an extra day.
create function public.authority_week_cells(cid uuid,w date)
returns table(bid uuid,label text,ch text,aid uuid,day date,dk text,seq int)
language sql stable set search_path=public,pg_temp as $$
 with ready as materialized (
   select p.*,s.stills,s.reels,
     row_number() over(partition by ch,aid order by bid) - 1 as position,
     count(*) over(partition by ch,aid) as brands
   from authority_programs(cid) p join client_authority_packages a on a.client_id=cid
   join authority_standards s on a.standard_code=s.code
   where p.issue is null and p.ch<>'web_page'
 ), candidates as (
   select r.*,j,
     case when ch='google_business' then 'gbp_posts' when ch='facebook' then 'facebook_posts' else 'blog_posts' end as key,
     case when ch='google_business' then j
          when j in (0,2,4) then j/2 else stills+(j-1)/2 end as ordinal
   from ready r cross join generate_series(0,4) j
   where case when ch='google_business' then j<amount
     when ch='blog' then j in (0,2,4) and j/2<amount
     when j in (0,2,4) then j/2<stills and j/2<amount
     else (j-1)/2<reels and stills+(j-1)/2<amount end
 )
 select c.bid,c.label,c.ch,c.aid,w+c.j,c.key,
    row_number() over(partition by c.bid,c.ch order by c.j)::integer
 from candidates c where c.ch<>'google_business' or
   mod(mod(((w-date '2000-01-03')/7)::bigint*c.amount+c.ordinal,c.brands)+c.brands,c.brands)=c.position
$$;

create function public.authority_plan_week(cid uuid,w date) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare s record; total int:=0; n int; today date:=delivery_today();
begin
 if not (coalesce(is_team(),false) or (session_user in ('postgres','supabase_admin') and current_setting('role')='none') or coalesce(current_setting('role')='service_role',false)) then raise insufficient_privilege; end if;
 if w is null or w<>delivery_week_start(w) or w>today+59 or not authority_eligible(cid) or w<delivery_week_start(today) or
    not exists(select from client_authority_packages p join authority_standards x on x.code=p.standard_code
      where p.client_id=cid and (p.resume_week is null or p.resume_week<=w)
        and x.delivery_id=(client_weekly_delivery_standard(cid,w)).id) then return 0; end if;
 perform pg_advisory_xact_lock(hashtextextended('delivery-plan:'||cid||':'||w,0));
 for s in select * from (select *,count(*) over(partition by bid,ch) weekly_count from authority_week_cells(cid,w)) cells
      where day>=today order by day,ch,bid loop
   -- Preserve even unattached, held, and legacy items. Do not backfill.
   continue when exists(select from content_plan_items i where i.client_id=cid and i.retired_at is null and
     ((i.brand_workspace_id is not distinct from s.bid and (i.standard_key=s.dk or i.channel::text=s.ch) and
          (i.planned_date=s.day or (i.standard_week=w and i.standard_week_seq=s.seq)))
       or (s.ch='google_business' and i.planned_date=s.day and i.channel='google_business'
           and (i.gbp_location_id is null or i.gbp_location_id=s.aid))));
   if exists(select from social_posts p where p.client_id=cid and p.platform::text=s.ch
      and (p.social_account_id is null or p.social_account_id=s.aid)
      and p.publish_status in ('scheduled','publishing','published')
      and (coalesce(p.published_at,p.scheduled_at) at time zone 'America/Chicago')::date=s.day)
   then
     perform authority_task(cid,'overlap:'||s.ch||':'||s.day||':'||s.aid,
       'Existing booking for '||s.label,'Keep the original booking on '||s.day||'. Review the destination.',today);
     continue;
   end if;
   -- A quota reduction or a changed rotation must not fill another day
   -- when the program already has its share for this week.
   continue when (select count(*) from content_plan_items e where e.client_id=cid and e.retired_at is null
       and e.brand_workspace_id is not distinct from s.bid and e.standard_key=s.dk and e.planned_date between w and w+6)>=s.weekly_count;
   insert into content_plan_items(client_id,week_start,deliverable,channel,purpose,topic,planned_date,
     brand_workspace_id,standard_key,standard_month,standard_week,standard_week_seq,gbp_location_id)
   values(cid,w,case s.ch when 'facebook' then 'social' when 'blog' then 'blog' else 'gbp' end,
     nullif(s.ch,'blog')::social_platform,case when s.ch='google_business' then 'service' else 'educational' end,
     left(s.label||' · '||s.ch||' · '||s.day,200),s.day,s.bid,s.dk,date_trunc('month',s.day)::date,w,s.seq,
     case when s.ch='google_business' then s.aid end) on conflict do nothing;
   get diagnostics n=row_count;
   total:=total+n;
 end loop;
 return total;
end $$;

-- Preserve all other versions of the existing planner and every legacy API.
do $plan$
declare x record; def text;
begin
 for x in select * from (values
  ('plan_delivery_week(uuid,date)','if std.id is null then return 0; end if;',
    'if std.id is null then return 0; end if;
     if std.version=3 then return public.authority_plan_week(p_client_id,w); end if;'),
  ('plan_delivery_month(uuid,date)','and (x.deliverable = ''page_refreshes'' or',
    'and (x.deliverable<>''page_refreshes'' or (client_weekly_delivery_standard(p_client_id,m_end-1)).version is distinct from 3
        or exists(select from public.authority_programs(p_client_id) v where v.bid is not distinct from x.brand_workspace_id
          and v.ch=''web_page'' and v.issue is null and public.authority_new_work(p_client_id)))
     and (x.deliverable = ''page_refreshes'' or'),
  ('authority_run_daily()','if not authority_eligible(c.id) then',
   'perform authority_task(c.id,''program:''||coalesce(p.bid::text,''primary'')||'':''||p.ch,
      ''Check ''||p.label||'' · ''||p.ch,p.issue,today)
      from authority_programs(c.id) p where p.issue is not null and p.issue<>''Program paused.'';
    if not authority_eligible(c.id) then'),
  ('authority_run_daily()', $old$if exists(select from content_plan_items where client_id=c.id and planned_date>=first_day
       and standard_key in ('facebook_posts','gbp_posts') and retired_at is null)
       or exists(select from social_posts where client_id=c.id and scheduled_at >= (first_day::timestamp at time zone 'America/Chicago'))
       or exists$old$, 'if exists'),
  ('authority_run_daily()', 'from delivery_standards where version=3;',
   'from delivery_standards where version=3 and id=(select x.delivery_id from client_authority_packages p
       join authority_standards x on x.code=p.standard_code where p.client_id=c.id);'),
  ('authority_problem(content_plan_items,social_posts)','if not authority_eligible(i.client_id) then',
    'if public.authority_program_issue(i.client_id,i.brand_workspace_id,i.channel::text,p.social_account_id,
        p.review_status=''approved'') is not null or
        (p.review_status<>''approved'' and not public.authority_new_work(i.client_id)) then'),
  ('authority_post_guard()', 'not authority_eligible(new.client_id)',
    'public.authority_program_issue(new.client_id,i.brand_workspace_id,i.channel::text,new.social_account_id,true) is not null'),
  ('authority_task(uuid,text,text,text,date)','where excluded.key=''authority-v3:error'' and',
   'where (excluded.key=''authority-v3:error'' or excluded.key like ''authority-v3:program:%'') and')
 ) v(sig,anchor,replacement) loop
   def:=pg_get_functiondef(('public.'||x.sig)::regprocedure);
   if cardinality(string_to_array(def,x.anchor))<>2 then raise exception 'Review % at %',x.sig,x.anchor; end if;
   execute replace(def,x.anchor,x.replacement);
 end loop;
end $plan$;
revoke all on function public.authority_programs(uuid),public.authority_week_cells(uuid,date),
 public.authority_plan_week(uuid,date) from public,anon,authenticated,service_role;

-- Reporting and monthly planners are callable by the team. Keep the private
-- evidence functions behind narrow authenticated projections.
create function public.authority_expected(cid uuid,b uuid,w date,k text) returns integer
language sql stable security definer set search_path=public,pg_temp as $$
 select count(*)::integer from authority_week_cells(cid,w) s where s.bid is not distinct from b and s.dk=k
   and (is_team() or (session_user in ('postgres','supabase_admin') and current_setting('role')='none') or current_setting('role')='service_role')
$$;
create function public.authority_refresh_allowed(cid uuid,b uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select (is_team() or (session_user in ('postgres','supabase_admin') and current_setting('role')='none') or current_setting('role')='service_role')
   and authority_new_work(cid) and authority_limit(cid,'web_page')>0
   and authority_program_issue(cid,b,'web_page',null) is null
$$;
revoke all on function public.authority_expected(uuid,uuid,date,text),public.authority_refresh_allowed(uuid,uuid) from public,anon;
grant execute on function public.authority_expected(uuid,uuid,date,text),public.authority_refresh_allowed(uuid,uuid) to authenticated,service_role;

do $p$
declare d text; a text;
begin
 d:=pg_get_functiondef('public.delivery_week_report(uuid,date,date,date)'::regprocedure);
 a:='case when g.unit_kind = ''unattributed'' or g.std is null then 0';
 if strpos(d,a)=0 then raise exception 'Review weekly reporting'; end if;
 execute replace(d,a,a||' when g.adopted and (g.std).version=3 then public.authority_expected(g.client_id,g.bid,g.w,g.deliverable)');
 d:=pg_get_functiondef('public.plan_delivery_month(uuid,date)'::regprocedure);
 a:=$a$exists(select from public.authority_programs(p_client_id) v where v.bid is not distinct from x.brand_workspace_id
          and v.ch='web_page' and v.issue is null and public.authority_new_work(p_client_id))$a$;
 if strpos(d,a)=0 then raise exception 'Review refresh planner'; end if;
 execute replace(d,a,'public.authority_refresh_allowed(p_client_id,x.brand_workspace_id)');
 d:=pg_get_functiondef('public.authority_run_daily()'::regprocedure);
 a:='2*greatest(1,(select count(*) from client_brand_workspaces where client_id=c.id))';
 if strpos(d,a)=0 then raise exception 'Review coverage checks'; end if;
 execute replace(d,a,'(select count(*) from authority_week_cells(c.id,delivery_week_start(d)) cell where cell.day=d and cell.ch<>''blog'')');
end $p$;
grant execute on function public.authority_plan_week(uuid,date) to authenticated,service_role;

-- Check again on the last hop, including a resend after an uncertain reply.
-- Only the publisher can call this probe. No external schedule is changed.
create function public.authority_send_allowed(post uuid, expected_key uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select from social_posts p join content_plan_items i on i.social_post_id=p.id and i.client_id=p.client_id
    where p.id=post and p.publish_key=expected_key and p.publish_status='publishing' and p.review_status='approved'
      and i.authority_format is not null and i.hold is null and i.retired_at is null and i.not_delivered_at is null
      and i.planned_date=(clock_timestamp() at time zone 'America/Chicago')::date
      and p.approved_hash=social_post_hash(social_post_snapshot(p))
      and authority_program_issue(p.client_id,i.brand_workspace_id,i.channel::text,p.social_account_id,true) is null)
$$;
revoke all on function public.authority_send_allowed(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.authority_send_allowed(uuid,uuid) to service_role;

-- Revalidate channel holds for requests queued before a program changed.
-- Preserve the existing claim and writer rules when a slot is outside V3.
create function public.authority_check_slot(sid uuid) returns void
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare i content_plan_items; ch text; aid uuid;
begin
 if session_user not in ('postgres','supabase_admin') and not coalesce(is_team() or current_setting('role')='service_role',false)
    then raise insufficient_privilege; end if;
 select * into i from content_plan_items where id=sid;
 if not found or (i.authority_format is null and
    (client_weekly_delivery_standard(i.client_id,i.planned_date)).version is distinct from 3) then return; end if;
 ch:=coalesce(i.channel::text,i.deliverable);
 select q.account_id into aid from authority_program_checks q where q.client_id=i.client_id
   and q.brand_id is not distinct from i.brand_workspace_id and q.channel=ch;
 if authority_program_issue(i.client_id,i.brand_workspace_id,ch,aid) is not null
     or (ch='google_business' and i.gbp_location_id is distinct from aid) or authority_limit(i.client_id,ch)=0
     or i.hold is not null or i.retired_at is not null or i.not_delivered_at is not null then
    raise exception 'New work blocked for this program or destination.';
 end if;
end $$;
revoke all on function public.authority_check_slot(uuid) from public,anon,authenticated,service_role;
grant execute on function public.authority_check_slot(uuid) to service_role;

do $drafts$
declare x record; def text; anchor text:=E'\nbegin\n';
begin
 for x in select * from (values
 ('social_slot_claim(uuid,text)', $a$(select substring(key from '^social_slot:([0-9a-f-]{36})$')::uuid from public.tasks where id=p_task_id)$a$),
 ('content_draft_request(uuid,text,text)','p_plan_item_id'),
 ('content_draft_open_weekly(jsonb)', $a$(select substring(notes from 'plan_item:([0-9a-f-]{36})')::uuid from public.tasks where id=(p->>'task_id')::uuid)$a$),
 ('content_draft_claim(uuid,text)','(select plan_item_id from public.content_drafts where id=p_draft_id)'),
 ('content_draft_write(jsonb)', $a$(select plan_item_id from public.content_drafts where id=(p->>'draft_id')::uuid)$a$),
 ('content_draft_write_with_hero(jsonb)', $a$(select plan_item_id from public.content_drafts where id=(p->>'draft_id')::uuid)$a$)
 ) v(sig,id_sql) loop
   def:=pg_get_functiondef(('public.'||x.sig)::regprocedure);
   if strpos(def,anchor)=0 then raise exception 'Inspect slot gate %',x.sig; end if;
   execute overlay(def placing anchor||'  perform public.authority_check_slot('||x.id_sql||');'||chr(10)
      from strpos(def,anchor) for length(anchor));
 end loop;
end $drafts$;
