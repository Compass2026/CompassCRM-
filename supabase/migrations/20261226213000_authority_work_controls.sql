-- Pending review only. The installed package migrations are immutable.
set local lock_timeout='3s';
create table public.authority_work_exclusions(
 client_id uuid primary key references public.clients on delete cascade,
 reason text not null check(length(btrim(reason))>0),
 created_at timestamptz not null default now()
);
alter table public.authority_work_exclusions enable row level security;
revoke all on public.authority_work_exclusions from public,anon,authenticated,service_role;
grant select on public.authority_work_exclusions to authenticated;
create policy authority_exclusions_read on public.authority_work_exclusions for select to authenticated using ((select public.is_team()));
-- Capture the custom account once. Missing package rows also fail closed.
insert into public.authority_work_exclusions(client_id,reason)
 select id,'Custom e-commerce program' from public.clients where lower(btrim(name))='ready to go active & leisure wear';
update public.authority_rollout r set excluded_clients=array(select distinct x from
 unnest(r.excluded_clients||array(select client_id from public.authority_work_exclusions)) x)
 where exists(select from public.authority_work_exclusions);

create function public.authority_new_work(cid uuid) returns boolean
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
 select exists(select from public.client_authority_packages p join public.clients c on c.id=p.client_id
 where p.client_id=cid and p.paused_at is null and c.service_scope='full'
 and not exists(select from public.authority_work_exclusions e where e.client_id=cid))
$$;
revoke all on function public.authority_new_work(uuid) from public,anon,authenticated,service_role;

grant select (client_id,paused_at) on public.client_authority_packages to service_role;
grant select (client_id) on public.authority_work_exclusions to service_role;
grant execute on function public.authority_new_work(uuid) to authenticated,service_role;

-- Reuse existing grants, ownership and function signatures. Stop on drift.
do $guard$
declare f record; d text; anchor text; replacement text;
begin
 for f in select * from (values
 ('authority_service_in_scope(uuid)','a.client_id is null or a.source=', 'a.source='),
 ('authority_service_in_scope(uuid)','left join public.client_authority_packages', 'join public.client_authority_packages'),
 ('authority_service_in_scope(uuid)','where c.id=p_client and','where c.id=p_client and public.authority_new_work(p_client) and'),
 ('authority_run_daily()', 'previous:=opened;', 'previous:=opened; if not public.authority_new_work(c.id) then continue; end if;'),
 ('authority_run_daily()', 'first_day:=delivery_next_monday(greatest(cfg.starts,today));',
   'first_day:=greatest(delivery_next_monday(cfg.starts),delivery_week_start(today)+21);'),
 ('plan_delivery_week(uuid,date)','from client_brand_workspaces x where x.client_id = p_client_id;',
    'from client_brand_workspaces x where x.client_id = p_client_id and x.status=''approved''; if units is null then return 0; end if;'),
 ('plan_delivery_month(uuid,date)','where x.unit_kind in (''brand'', ''client'') and x.remaining > 0',
    'where x.unit_kind in (''brand'', ''client'') and x.remaining > 0 and (x.brand_workspace_id is null or exists(select 1 from client_brand_workspaces bw where bw.id=x.brand_workspace_id and bw.status=''approved''))'),
 ('delivery_week_report(uuid,date,date,date)','then g.overflow end,',
   'and row_number() over (partition by r.client_id,r.w,r.deliverable order by r.bid nulls last)=1 then g.overflow end,'),
 ('delivery_week_report(uuid,date,date,date)','ws.client_id = cl.client_id','ws.client_id = cl.client_id and ws.status=''approved''')
 ) as x(sig,old_src,new_src) loop
  d:=pg_get_functiondef(('public.'||f.sig)::regprocedure);
  if f.sig like 'delivery_week_report%' and f.old_src like 'ws.%' then
    anchor:='join client_brand_workspaces ws on '||f.old_src;
    replacement:='join client_brand_workspaces ws on '||f.new_src;
  else anchor:=f.old_src;replacement:=f.new_src; end if;
  if cardinality(string_to_array(d,anchor))<>2 then raise exception 'Review guard for % at %',f.sig,anchor; end if;
  execute replace(d,anchor,replacement);
 end loop;
 for f in select * from (values
 ('plan_delivery_months()','cl.id'),('plan_delivery_weeks()','cl.id'),
 ('create_weekly_blog_tasks()','cl.id'),('queue_delivery_week_drafts(uuid,date)','cl.id'),
 ('queue_page_refresh_slots(date)','p.client_id')
 ) x(sig,cid) loop
  d:=pg_get_functiondef(('public.'||f.sig)::regprocedure);
  anchor:='not exists (select 1 from public.client_authority_packages ap where ap.client_id = '||f.cid||' and ap.paused_at is not null)';
  if strpos(d,anchor)=0 then raise exception 'Missing scheduler predicate %',f.sig; end if;
  execute replace(d,anchor,'public.authority_new_work('||f.cid||')');
 end loop;
 for f in select * from (values
 ('plan_delivery_week(uuid,date)','p_client_id','return 0;'),
 ('plan_delivery_month(uuid,date)','p_client_id','return 0;'),
 ('fire_foundation_worker(uuid,text)','p_client_id','return;'),
 ('drafter_write(jsonb)','v_client',''),
 ('authority_draft_start(uuid)','(select client_id from public.tasks where id=p_task_id)',''),
 ('social_slot_claim(uuid,text)','(select client_id from public.tasks where id=p_task_id)',''),
 ('content_draft_open_weekly(jsonb)','(select client_id from public.tasks where id=(p->>''task_id'')::uuid)',''),
 ('content_draft_request(uuid,text,text)','(select client_id from public.content_plan_items where id=p_plan_item_id)',''),
 ('content_draft_write(jsonb)','(select client_id from public.content_drafts where id=(p->>''draft_id'')::uuid)',''),
 ('content_draft_write_with_hero(jsonb)','(select client_id from public.content_drafts where id=(p->>''draft_id'')::uuid)','')
 ) x(sig,cid,stop) loop
  d:=pg_get_functiondef(('public.'||f.sig)::regprocedure);
  anchor:=E'\nbegin\n';
  if strpos(d,anchor)=0 then raise exception 'Missing guard entry %',f.sig; end if;
  replacement:=anchor||format('  if %1$s is not null and not public.authority_new_work(%1$s) then ',f.cid)
    ||case when f.stop='' then 'raise exception ''New work blocked by package pause, exclusion or missing package'' using errcode=''P0001'';'
       else 'raise notice ''New work blocked by package pause, exclusion or missing package''; '||f.stop end||' end if;'||chr(10);
  execute overlay(d placing replacement from strpos(d,anchor) for length(anchor));
 end loop;
end $guard$;

-- Only V3 claim refusals require manual release of the open check task.
-- A new approval invalidates the old block. Calendar collisions are rechecked
-- normally. Never rewrite the approved social post or change its due time.
create view public.authority_publisher_due with (security_invoker=true) as
 select p.* from public.social_posts p
 where p.publish_status='scheduled' and p.review_status='approved'
 and (p.approved_snapshot->>'authority_day' is null or not exists (
   select from public.publisher_runs r join public.tasks t on t.id=r.task_id
    where r.post_id=p.id and r.client_id=p.client_id and r.outcome='blocked'
      and r.detail like 'Claim refused:%' and r.created_at>=p.reviewed_at
      and t.status<>'done' and t.key='publisher_check_post'));
revoke all on public.authority_publisher_due from public,anon,authenticated,service_role;
grant select on public.authority_publisher_due to service_role;

-- A map-only upgrade starts the existing checklist. It grants no publishing
-- permission and never resets an earlier hold or a custom exclusion.
create function public.authority_scope_upgrade() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if not exists(select from public.authority_work_exclusions where client_id=new.id) then
   insert into public.client_authority_packages(client_id,source,source_ref)
   values(new.id,'onboarding','Upgraded to full service. Verify program coverage before activation.')
   on conflict(client_id) do nothing;
   perform public.enroll_client_onboarding(new.id);
 end if;
 return null;
end $$;
revoke all on function public.authority_scope_upgrade() from public,anon,authenticated,service_role;
create trigger clients_zz_authority_upgrade after update of service_scope on public.clients
 for each row when(old.service_scope='map_tracking' and new.service_scope='full')
 execute function public.authority_scope_upgrade();
