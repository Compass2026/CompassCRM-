-- One immutable revision per explicit edit. No automatic classification of legacy leads.
create table public.connect_sales (
  inquiry_id uuid not null,
  client_id uuid not null,
  revision integer not null check (revision > 0),
  actor_id uuid references public.portal_users(id) on delete set null,
  stage text not null check (stage in ('new','contacted','estimate','won','lost')),
  estimate_cents bigint check(estimate_cents between 1 and 99999999999),
  agreed_cents bigint check(agreed_cents between 1 and 99999999999),
  loss_reason text check(length(btrim(loss_reason)) between 1 and 200),
  outcome_on date,
  status_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  primary key(inquiry_id,revision),
  foreign key(inquiry_id,client_id) references public.inquiries(id,client_id) on delete cascade,
  check(stage <> 'estimate' or estimate_cents is not null),
  check((stage='won')=(agreed_cents is not null)),
  check((stage='lost')=(loss_reason is not null)),
  check((stage in ('won','lost'))=(outcome_on is not null))
);
alter table public.connect_sales enable row level security;
revoke all on public.connect_sales from public,anon,authenticated;

create function public.crm_connect_sale(
  p_inquiry uuid,p_revision integer,p_status text,p_changed timestamptz,
  p_stage text,p_estimate bigint,p_agreed bigint,p_reason text,p_outcome date,p_distinct boolean
) returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare
  lead record;
  prev public.connect_sales%rowtype;
  target text;
  changed timestamptz;
begin
  -- Serialize bookings in the workspace, including simultaneous saves on repeat contacts.
  select i.*,u.id as actor into lead from public.inquiries i
    join public.crm_lite_settings s on s.client_id=i.client_id and s.enabled and s.portal_enabled and s.workspace_enabled
    join public.connect_pilot_access a on a.client_id=i.client_id
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where i.id=p_inquiry and i.client_id=public.portal_client_id()
      and u.auth_user_id=auth.uid() and u.is_active and u.access_scope='leads_only'
    for update of i,s;
  if not found then raise exception 'sale_unavailable' using errcode='42501'; end if;
  select * into prev from public.connect_sales where inquiry_id=lead.id and client_id=lead.client_id
    order by revision desc limit 1;
  if p_revision is distinct from coalesce(prev.revision,0) or p_status is distinct from lead.status
    or p_changed is distinct from lead.status_changed_at then
    raise exception 'sale_changed' using errcode='40001';
  end if;
  p_reason := nullif(btrim(p_reason),'');
  if p_stage is null or p_stage not in ('new','contacted','estimate','won','lost')
    or (p_stage='estimate' and p_estimate is null)
    or (p_stage='won')<>(p_agreed is not null)
    or (p_stage='lost')<>(p_reason is not null)
    or (p_stage in ('won','lost'))<>(p_outcome is not null)
    or p_outcome < (lead.received_at at time zone 'America/Chicago')::date
    or p_outcome > (now() at time zone 'America/Chicago')::date
    or p_estimate not between 1 and 99999999999 or p_agreed not between 1 and 99999999999
    or length(p_reason)>200 then raise exception 'invalid_sale' using errcode='22023'; end if;
  if p_stage='won' and p_distinct is not true and exists(
    select 1 from public.inquiries i
    join lateral (select * from public.connect_sales x where x.inquiry_id=i.id
      and x.client_id=i.client_id order by revision desc limit 1) last_sale on true
    where i.client_id=lead.client_id and i.id<>lead.id and i.status='closed'
      and last_sale.stage='won' and last_sale.status_at is not distinct from i.status_changed_at
      and ((nullif(i.phone_e164,'')=lead.phone_e164)
        or lower(nullif(btrim(i.email),''))=lower(btrim(lead.email)))
  ) then raise exception 'possible_duplicate' using errcode='22023'; end if;
  target := case when p_stage in ('won','lost') then 'closed'
    when p_stage='estimate' then 'contacted' else p_stage end;
  -- Preserve CRM history, authorization and follow-up pause behavior.
  perform public.crm_inquiry_set_status(lead.id,target,lead.status);
  select status_changed_at into changed from public.inquiries where id=lead.id;
  insert into public.connect_sales(inquiry_id,client_id,actor_id,revision,stage,
    estimate_cents,agreed_cents,loss_reason,outcome_on,status_at)
    values(lead.id,lead.client_id,lead.actor,p_revision+1,p_stage,p_estimate,p_agreed,p_reason,p_outcome,changed);
  return p_revision+1;
end $$;
revoke all on function public.crm_connect_sale(uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) from public,anon,authenticated;
grant execute on function public.crm_connect_sale(uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) to authenticated;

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
  ) end as connect_sale
from public.inquiries i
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
