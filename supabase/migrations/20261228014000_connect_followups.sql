-- One append-only history per inquiry. The latest revision is the current state.
create table public.connect_followups (
  inquiry_id uuid not null,
  client_id uuid not null,
  revision integer not null check (revision > 0),
  actor_id uuid references public.portal_users(id) on delete set null,
  action text not null check (action in ('scheduled','rescheduled','completed')),
  due_on date not null,
  task text not null check (length(btrim(task)) between 1 and 160),
  created_at timestamptz not null default clock_timestamp(),
  primary key (inquiry_id,revision),
  foreign key(inquiry_id,client_id) references public.inquiries(id,client_id) on delete cascade
);
alter table public.connect_followups enable row level security;
revoke all on public.connect_followups from public, anon, authenticated;

create function public.crm_connect_followup(p_inquiry uuid, p_revision integer,
  p_action text, p_due date, p_task text)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare
  lead record;
  previous public.connect_followups%rowtype;
  active boolean;
begin
  select i.id, i.client_id, i.status, u.id as actor into lead
  from public.inquiries i
  join public.crm_lite_settings s on s.client_id=i.client_id and s.enabled and s.portal_enabled and s.workspace_enabled
  join public.connect_pilot_access a on a.client_id=i.client_id
  join public.portal_users u on u.id=a.portal_user_id and u.client_id=i.client_id
  where i.id=p_inquiry and i.client_id=public.portal_client_id()
    and u.auth_user_id=auth.uid() and u.is_active and u.access_scope='leads_only'
  for update of i;
  if not found then raise exception 'followup_unavailable' using errcode='42501'; end if;
  select * into previous from public.connect_followups
    where inquiry_id=lead.id and client_id=lead.client_id order by revision desc limit 1;
  if p_revision is distinct from coalesce(previous.revision,0) then
    raise exception 'followup_changed' using errcode='40001';
  end if;
  active := coalesce(previous.action <> 'completed',false);
  if p_action='completed' and active then
    p_due := previous.due_on;
    p_task := previous.task;
  elsif p_action is distinct from (case when active then 'rescheduled' else 'scheduled' end)
    or lead.status='closed' or p_due is null or not isfinite(p_due)
    or p_due not between date '2000-01-01' and date '2100-12-31'
    or p_task is null or length(btrim(p_task)) not between 1 and 160 then
    raise exception 'invalid_followup' using errcode='22023';
  end if;
  insert into public.connect_followups(inquiry_id,client_id,actor_id,revision,action,due_on,task)
  values(lead.id,lead.client_id,lead.actor,p_revision+1,p_action,p_due,btrim(p_task));
  return p_revision+1;
end $$;
revoke all on function public.crm_connect_followup(uuid,integer,text,date,text) from public,anon,authenticated;
grant execute on function public.crm_connect_followup(uuid,integer,text,date,text) to authenticated;

-- The list selects only the latest reminder. History is requested on opening
-- one lead. No provider identifiers, private drafts, recordings or message
-- bodies are returned here. Existing channel controls own the conversations.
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
      select c.created_at, case when c.direction='inbound' then 'Incoming call' else 'Outgoing call' end,
        c.status::text || case when c.duration is null then '' else ' · ' || c.duration || ' sec' end
      from public.client_voice_calls c where c.client_id=i.client_id and c.inquiry_id=i.id and c.status <> 'prepared'
      union all
      select m.message_at,case when m.status='received' then 'Incoming email' else 'Outgoing email' end,
        coalesce(m.delivery_status::text,m.status::text)
      from public.client_email_threads t join public.client_email_messages m
        on m.thread_id=t.id and m.client_id=t.client_id
      where t.inquiry_id=i.id and t.client_id=i.client_id
      union all
      select m.created_at,case when m.direction='inbound' then 'Incoming text' else 'Outgoing text' end,
        coalesce(m.provider_status::text,'Status unavailable') ||
          case when m.inquiry_id is null then ' · Shared phone history' else '' end
      from public.communication_messages m
      where m.client_id=i.client_id and (m.inquiry_id=i.id or
        (m.inquiry_id is null and m.created_at>=i.received_at and i.phone_e164 is not null
          and ((m.direction='inbound' and m.from_e164=i.phone_e164)
            or (m.direction='outbound' and m.to_e164=i.phone_e164))))
    ) h
  ),'[]'::jsonb) end as connect_activity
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
