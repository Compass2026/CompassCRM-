-- Source reviews never rewrite an intake, sale, recording or provider event.
create schema if not exists connect_private;
revoke all on schema connect_private from public,anon,authenticated;
create table connect_private.source_reviews (
  inquiry_id uuid not null, client_id uuid not null, revision integer not null check(revision>0),
  actor_id uuid references public.portal_users(id) on delete set null,
  kind text not null check(kind in ('unreviewed','opportunity','linked','test')),
  primary_id uuid, source text not null check(source in
    ('auto','unknown','google_ads','google_organic','gbp','facebook','meta_ads','referral','other')),
  evidence text not null check(evidence in ('auto','reported','reviewed')),
  created_at timestamptz not null default clock_timestamp(),
  primary key(inquiry_id,revision),
  foreign key(inquiry_id,client_id) references public.inquiries(id,client_id) on delete cascade,
  foreign key(primary_id,client_id) references public.inquiries(id,client_id),
  check((kind='linked')=(primary_id is not null) and inquiry_id is distinct from primary_id),
  check((source='auto')=(evidence='auto'))
);
-- Only verified dedicated numbers belong here. Leave shared numbers unmapped.
create table connect_private.source_numbers (
  client_id uuid not null, destination text not null check(destination ~ '^[+][1-9][0-9]{6,14}$'),
  source text not null check(source in ('google_ads','google_organic','gbp','facebook','meta_ads','referral','other')),
  starts_at timestamptz not null, ends_at timestamptz check(ends_at>starts_at),
  primary key(client_id,destination,starts_at)
);
alter table connect_private.source_reviews enable row level security;
alter table connect_private.source_numbers enable row level security;
revoke all on connect_private.source_reviews,connect_private.source_numbers from public,anon,authenticated;

create view connect_private.latest_review with(security_barrier=true) as
  select distinct on (inquiry_id) * from connect_private.source_reviews order by inquiry_id,revision desc;
revoke all on connect_private.latest_review from public,anon,authenticated;

create function public.crm_connect_source(p_inquiry uuid,p_revision integer,p_kind text,p_primary uuid,
  p_source text,p_evidence text) returns integer
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare lead record;
begin
  select i.id,i.client_id,i.status_changed_at,i.status,u.id actor into lead
    from public.inquiries i join public.crm_lite_settings s on s.client_id=i.client_id
    join public.connect_pilot_access a on a.client_id=s.client_id
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where i.id=p_inquiry and s.enabled and s.portal_enabled and s.workspace_enabled
      and i.client_id=public.portal_client_id() and u.auth_user_id=auth.uid()
      and u.is_active and u.access_scope='leads_only' for update of i,s;
  if not found then raise exception 'review_unavailable' using errcode='42501'; end if;
  if p_revision is distinct from coalesce((select revision from connect_private.latest_review where inquiry_id=lead.id),0)
    then raise exception 'review_changed' using errcode='40001'; end if;
  if p_kind in ('test','linked') and (
    exists(select 1 from connect_private.latest_review where client_id=lead.client_id and primary_id=lead.id)
    or exists(select 1 from (select * from public.connect_sales where inquiry_id=lead.id and client_id=lead.client_id
      order by revision desc limit 1) x where x.status_at is not distinct from lead.status_changed_at
      and x.stage in ('won','lost','estimate'))
  ) then raise exception 'resolve_sale_or_links' using errcode='22023'; end if;
  if p_kind='linked' and not exists(
    select from public.inquiries i left join connect_private.latest_review r
      on r.inquiry_id=i.id and r.client_id=i.client_id
    where i.id=p_primary and i.client_id=lead.client_id and i.id<>lead.id
      and coalesce(r.kind,'unreviewed') in ('unreviewed','opportunity')
  ) then raise exception 'invalid_primary' using errcode='22023'; end if;
  insert into connect_private.source_reviews(inquiry_id,client_id,revision,actor_id,kind,primary_id,source,evidence)
    values(lead.id,lead.client_id,p_revision+1,lead.actor,p_kind,p_primary,p_source,p_evidence);
  return p_revision+1;
end $$;
revoke all on function public.crm_connect_source(uuid,integer,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.crm_connect_source(uuid,integer,text,uuid,text,text) to authenticated;

-- crm_connect_sale and crm_connect_source serialize on the same settings row.
create function connect_private.primary_sales_only() returns trigger language plpgsql
set search_path=pg_catalog,pg_temp as $$
begin
  if exists(select 1 from connect_private.latest_review where inquiry_id=new.inquiry_id
    and client_id=new.client_id and kind in ('test','linked')) then
    raise exception 'use_primary_lead' using errcode='22023';
  end if;
  return new;
end $$;
create trigger primary_sales_only before insert on public.connect_sales
  for each row execute function connect_private.primary_sales_only();

create or replace view public.portal_inquiries with (security_invoker=false,security_barrier=true) as
select i.id,i.client_id,i.name,i.email,i.phone,i.phone_e164,i.location,i.service_type,
  i.budget,i.message,i.page_url,i.submitted_at,i.received_at,i.status,i.status_changed_at,
  case when access.allowed then (
    select jsonb_build_object('revision',f.revision,'action',f.action,'due',f.due_on,'task',f.task)
    from public.connect_followups f where f.inquiry_id=i.id and f.client_id=i.client_id
    order by f.revision desc limit 1
  ) end as connect_followup,
  case when access.allowed then coalesce((
    select jsonb_agg(jsonb_build_object('at',h.at,'label',h.label,'detail',h.detail) order by h.at desc,h.label)
    from (
      select f.created_at as at, 'Follow-up ' || f.action as label,
        f.task || ' · ' || to_char(f.due_on,'Mon FMDD, YYYY') as detail
      from public.connect_followups f where f.client_id=i.client_id and f.inquiry_id=i.id
      union all
      select x.created_at, 'Sales · ' || case x.stage when 'estimate' then 'Estimate sent' else initcap(x.stage) end,
        concat_ws(' · ', 'Revision ' || x.revision,
          case when x.estimate_cents is not null then 'Estimate $' || (x.estimate_cents/100.0)::numeric(12,2) end,
          case when x.agreed_cents is not null then 'Booked $' || (x.agreed_cents/100.0)::numeric(12,2) end,
          x.loss_reason,to_char(x.outcome_on,'Mon FMDD, YYYY'))
      from public.connect_sales x where x.client_id=i.client_id and x.inquiry_id=i.id
      union all
      select r.created_at,'Source review',
        concat_ws(' · ',initcap(r.kind),replace(r.source,'_',' '),r.evidence,'Revision '||r.revision)
      from connect_private.source_reviews r where r.client_id=i.client_id and r.inquiry_id=i.id
    ) h
  ),'[]'::jsonb) end as connect_activity,
  case when access.allowed then (
    -- A subsequent status change by the agency invalidates the old outcome.
    -- Keep its revision for the next save and its history for corrections.
    select jsonb_build_object('revision',x.revision) ||
      case when x.status_at is not distinct from i.status_changed_at
        and i.status=case when x.stage in ('won','lost') then 'closed' when x.stage='estimate' then 'contacted' else x.stage end
      then jsonb_build_object('stage',x.stage,'estimate',x.estimate_cents,'agreed',x.agreed_cents,
        'reason',x.loss_reason,'outcome',x.outcome_on) else '{}'::jsonb end
    from public.connect_sales x where x.client_id=i.client_id and x.inquiry_id=i.id
    order by x.revision desc limit 1
  ) end as connect_sale,
  case when access.allowed then jsonb_build_object(
    'route',case s0.kind when 'phone_call' then 'Phone call' when 'website_form' then 'Website form' else 'Other' end,
    'revision',coalesce(r.revision,0),'kind',coalesce(r.kind,'unreviewed'),'primary',r.primary_id,
    'source',coalesce(r.source,'auto'),'evidence',coalesce(r.evidence,'auto'),
    'mapped',case when s0.kind='phone_call' then (
      select jsonb_agg(distinct m.source) from public.client_voice_calls c join connect_private.source_numbers m
        on m.client_id=c.client_id and m.destination=c.to_number and c.created_at>=m.starts_at
          and (m.ends_at is null or c.created_at<m.ends_at)
      where c.client_id=i.client_id and c.inquiry_id=i.id and c.direction='inbound'
    ) end
  ) end as connect_source
from public.inquiries i
left join public.inquiry_sources s0 on i.source_id=s0.id and s0.client_id=i.client_id
left join connect_private.latest_review r on r.inquiry_id=i.id and r.client_id=i.client_id
join public.crm_lite_settings s on s.client_id=i.client_id and s.enabled and s.portal_enabled
cross join lateral (
  select s.workspace_enabled and exists (
    select 1 from public.connect_pilot_access a
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where a.client_id=s.client_id and u.is_active and u.auth_user_id=(select auth.uid())
      and u.access_scope='leads_only'
  ) as allowed
) access
where i.client_id=(select public.portal_client_id());
revoke all on public.portal_inquiries from public,anon,authenticated;
grant select on public.portal_inquiries to authenticated;
