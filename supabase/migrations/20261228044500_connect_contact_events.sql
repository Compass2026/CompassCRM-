-- Only completed actions from workspace channels, tied to the original inquiry.
-- No matching on shared phone numbers and no historical stage backfill.
create view connect_private.contact_evidence as
select m.client_id,t.inquiry_id,m.id as event_id,'client_email_messages'::text as origin,
  'Email'::text as channel,m.message_at as started_at,m.actor_id
from public.client_email_messages m
join public.client_email_threads t on t.client_id=m.client_id and t.id=m.thread_id
where m.actor_id is not null and m.status='accepted' and nullif(m.provider_message_id,'') is not null
  and coalesce(m.delivery_status,'sent') in ('sent','delivered')
union all
select m.client_id,m.inquiry_id,m.id,'communication_messages','Text',m.created_at,m.client_actor_id
from public.communication_messages m
where m.direction='outbound' and m.client_actor_id is not null and m.inquiry_id is not null
  and nullif(m.provider_message_sid,'') is not null and m.provider_status in ('sent','delivered','read')
union all
select c.client_id,c.inquiry_id,c.id,'client_voice_calls','Call',c.created_at,c.actor_id
from public.client_voice_calls c
where c.inquiry_id is not null and nullif(c.provider_sid,'') is not null
  and (c.direction='inbound' or (c.direction='outbound' and c.actor_id is not null))
  and (c.status='in-progress' or (c.status='completed' and c.duration>0))
  -- On a mobile callback, the first leg only calls the business owner.
  and (c.callback_request_id is null or c.callback_phase in ('connected','finished'));
revoke all on connect_private.contact_evidence from public,anon,authenticated;

create function connect_private.record_first_contact() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  event record;
  lead record;
  changed timestamptz;
  previous text := coalesce(current_setting('compass.crm_write',true),'');
begin
  select e.* into event from connect_private.contact_evidence e
    where e.client_id=new.client_id and e.origin=tg_table_name and e.event_id=new.id;
  if not found then return new; end if;
  select i.id,i.client_id,i.status_changed_at into lead
  from public.inquiries i
  join public.crm_lite_settings s on s.client_id=i.client_id
  where i.client_id=event.client_id and i.id=event.inquiry_id and i.status='new'
    and s.enabled and s.portal_enabled and s.workspace_enabled
    and event.started_at >= coalesce(i.status_changed_at,i.received_at)
    and exists (
      select 1 from public.connect_pilot_access a
      join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
      where a.client_id=i.client_id and u.is_active and u.auth_user_id is not null
        and u.access_scope='leads_only' and (event.actor_id is null or event.actor_id=u.auth_user_id)
    )
  for update of i;
  if not found or exists (
    select 1 from connect_private.latest_review r where r.client_id=lead.client_id
    and r.inquiry_id=lead.id and r.kind in ('linked','test')
  ) then return new; end if;
  changed := clock_timestamp();
  perform set_config('compass.crm_write','on',true);
  update public.inquiries set status='contacted',status_changed_at=changed
    where id=lead.id and client_id=lead.client_id and status='new';
  if found then
    insert into public.inquiry_events (client_id,inquiry_id,kind,from_status,to_status,actor_kind,actor_name)
      values(lead.client_id,lead.id,'status_changed','new','contacted','system','Compass Connect · '||event.channel);
    -- Preserve a provisional estimate from an explicitly saved New stage.
    insert into public.connect_sales(client_id,inquiry_id,revision,stage,estimate_cents,status_at)
      select client_id,inquiry_id,revision+1,'contacted',estimate_cents,changed from (
        select x.* from public.connect_sales x where x.client_id=lead.client_id and x.inquiry_id=lead.id
        order by revision desc limit 1
      ) prior where stage='new' and status_at is not distinct from lead.status_changed_at and estimate_cents is not null;
  end if;
  perform set_config('compass.crm_write',previous,true);
  return new;
end $$;
revoke all on function connect_private.record_first_contact() from public,anon,authenticated;

create trigger connect_email_contact after insert or update of status,provider_message_id,delivery_status
on public.client_email_messages for each row when (new.status='accepted' and new.actor_id is not null)
execute function connect_private.record_first_contact();
create trigger connect_sms_contact after insert or update of provider_status,provider_message_sid
on public.communication_messages for each row when (new.direction='outbound' and new.inquiry_id is not null
  and new.provider_status in ('sent','delivered','read'))
execute function connect_private.record_first_contact();
create trigger connect_call_contact after insert or update of status,duration,callback_phase
on public.client_voice_calls for each row when (new.inquiry_id is not null and new.status in ('in-progress','completed'))
execute function connect_private.record_first_contact();

create or replace view connect_private.lead_data with (security_barrier=true) as
select s.preview,i.id,i.client_id,i.name,i.email,i.phone,i.phone_e164,i.location,i.service_type,
  i.budget,i.message,i.page_url,i.submitted_at,i.received_at,i.status,i.status_changed_at,
  case when s.pilot then (
    select jsonb_build_object('revision',f.revision,'action',f.action,'due',f.due_on,'task',f.task)
    from public.connect_followups f where f.inquiry_id=i.id and f.client_id=i.client_id
    order by f.revision desc limit 1
  ) end as connect_followup,
  case when s.pilot then coalesce((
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
  case when s.pilot then (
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
  case when s.pilot then jsonb_build_object(
    'lastContact',(
      select jsonb_build_object('at',e.started_at,'method',e.channel)
      from connect_private.contact_evidence e
      where e.client_id=i.client_id and e.inquiry_id=i.id order by e.started_at desc,e.event_id limit 1
    ),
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
join connect_private.workspace_scope s on s.client_id=i.client_id;
