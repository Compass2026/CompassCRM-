-- PRIVATE REHEARSAL CANDIDATE ONLY. Not a migration. No default enabled row,
-- trigger, scheduler, notification job, provider send, or activation.
-- A manager must classify a fresh website receipt; the canonical assignment RPC
-- and its revision checks are reused. All customer-care output is inert intent.
create table connect_baseline_private.website_automation_settings (
  client_id uuid primary key references public.clients(id),
  enabled boolean not null default false,
  effective_from timestamptz not null,
  source_ids uuid[] not null check (cardinality(source_ids)>0),
  sender_number_id uuid,
  disclosure_version text,
  ack_template_version text,
  check(ack_template_version is null or
    (sender_number_id is not null and disclosure_version is not null))
);
create table connect_baseline_private.website_automation_reviews (
  client_id uuid not null,
  inquiry_id uuid not null,
  receipt_event_id uuid not null unique,
  request_id uuid not null,
  actor_member_id uuid not null,
  category text not null check(category in ('customer_inquiry','vendor','test','spam')),
  owner_member_id uuid,
  assignment_revision integer,
  receipt_at timestamptz not null,
  classified_at timestamptz not null default clock_timestamp(),
  followup_due_at timestamptz,
  ack_intent boolean not null default false,
  ack_reason text not null,
  primary key (client_id,inquiry_id),
  unique(client_id,request_id),
  foreign key(inquiry_id,client_id) references public.inquiries(id,client_id),
  check ((owner_member_id is null) = (followup_due_at is null)),
  check (category='customer_inquiry' or (owner_member_id is null and not ack_intent))
);
alter table connect_baseline_private.website_automation_settings enable row level security;
alter table connect_baseline_private.website_automation_reviews enable row level security;
revoke all on connect_baseline_private.website_automation_settings,connect_baseline_private.website_automation_reviews
  from public,anon,authenticated,service_role;

-- Exact manager identity comes from the existing BHG staff pilot, never from
-- a caller-provided actor or the Compass-only hosted owner binding.
create function connect_baseline_private.website_automation_manager(p_client uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_actor uuid;
begin
  perform connect_baseline_private.lock_bhg_staff_pilot(p_client);
  select m.id into v_actor
  from connect_baseline_private.staff_members m
  join connect_baseline_private.bhg_staff_pilot b on b.client_id=m.client_id and b.enabled
  join public.clients c on c.id=m.client_id and c.status in ('active','launching')
  join public.crm_lite_settings s on s.client_id=m.client_id and s.enabled and s.workspace_enabled
  where m.client_id=p_client and m.auth_user_id=auth.uid() and m.active
    and m.role in ('owner','manager') and connect_baseline_private.bhg_staff_member_valid(m.id)
  for share of m,b,c,s;
  if v_actor is null then raise exception 'website_automation_unavailable' using errcode='42501';end if;
  return v_actor;
end $$;
revoke all on function connect_baseline_private.website_automation_manager(uuid)
  from public,anon,authenticated,service_role;

-- Look only for actual existing receipt/suppression records. Return a reason,
-- not phone, credential, body, or other tenant data. No delivery path exists.
create function connect_baseline_private.website_automation_ack_reason(p_client uuid,p_inquiry uuid,p_receipt_at timestamptz)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare l public.inquiries%rowtype; cfg connect_baseline_private.website_automation_settings%rowtype;
begin
  select * into l from public.inquiries where client_id=p_client and id=p_inquiry;
  select * into cfg from connect_baseline_private.website_automation_settings where client_id=p_client and enabled;
  if l.id is null or cfg.client_id is null then return 'disabled'; end if;
  if l.status <> 'new' then return 'lead_not_new';end if;
  if p_receipt_at<cfg.effective_from or not(l.source_id=any(cfg.source_ids))
    or not exists(select 1 from public.inquiry_sources s where s.id=l.source_id and s.client_id=p_client and s.enabled and s.kind='website_form')
    then return 'source_or_activation_changed';end if;
  if exists(select 1 from connect_private.latest_review r where r.client_id=p_client and r.inquiry_id=p_inquiry and r.kind in ('test','linked'))
    then return 'test_or_linked';end if;
  if l.phone_e164 is null or l.contact_id is null then return 'no_contact_phone';end if;
  -- A recipient opting out in any SMS consent class blocks care. A subsequent
  -- human response or outbound attempt inhibits another acknowledgment.
  if exists(select 1 from public.communication_consents c where c.client_id=p_client
    and c.phone_e164=l.phone_e164 and c.status='opted_out') then return 'opted_out';end if;
  if exists(select 1 from public.communication_messages m
    where m.client_id=p_client and m.created_at>=p_receipt_at
      and m.direction='inbound' and m.from_e164=l.phone_e164)
    then return 'inbound_reply_received';end if;
  if exists(select 1 from public.communication_messages m
    where m.client_id=p_client and m.created_at>=p_receipt_at and m.direction='outbound'
      and m.to_e164=l.phone_e164 and m.provider_status in ('failed','undelivered'))
    then return 'outbound_attempt_failed';end if;
  if exists(select 1 from public.communication_messages m
    where m.client_id=p_client and m.created_at>=p_receipt_at and m.direction='outbound' and m.to_e164=l.phone_e164)
    then return 'outbound_already_attempted';end if;
  if exists(select 1 from public.inquiries i where i.client_id=p_client and i.id<>p_inquiry
    and i.contact_id=l.contact_id and i.status='new' and i.received_at>=cfg.effective_from)
    then return 'repeat_contact_review';end if;
  if cfg.ack_template_version is null or cfg.disclosure_version is null or cfg.sender_number_id is null
    then return 'template_or_sender_not_approved';end if;
  -- Consent MUST have been explicitly granted on this exact inquiry, not
  -- inferred from an earlier grant or a populated phone field. Require the
  -- current consent row, matched receipt ID and the approved wording version.
  if not exists(select 1 from public.inquiry_events e join public.communication_consents c
    on c.id::text=e.detail->>'consent_id' and c.client_id=e.client_id
    where e.client_id=p_client and e.inquiry_id=p_inquiry and e.kind='sms_consent'
      and e.actor_kind='website' and e.detail->>'outcome' in ('granted','already_granted')
      and e.detail->>'disclosure_version'=cfg.disclosure_version
      and c.contact_id=l.contact_id and c.phone_e164=l.phone_e164
      and c.consent_type='sms_customer_care' and c.status='granted'
      and c.disclosure_version=cfg.disclosure_version and c.consented_at is not null
      and c.revoked_at is null) then return 'no_exact_form_care_consent';end if;
  if not exists(select 1 from public.client_communication_settings cs
    join public.communication_numbers n on n.client_id=cs.client_id and n.id=cfg.sender_number_id
    join public.communication_accounts a on a.id=n.communication_account_id and a.client_id=n.client_id
    join public.communication_messaging_services ms on ms.id=n.messaging_service_id and ms.client_id=n.client_id
      and ms.communication_account_id=a.id
    join public.communication_compliance_profiles cp on cp.communication_number_id=n.id
      and cp.client_id=n.client_id and cp.communication_account_id=a.id
    where cs.client_id=p_client and cs.enabled and cs.outbound_enabled
      and n.status='active' and n.sms_enabled and n.is_primary and n.provider='twilio'
      and a.status='active' and a.provider='twilio'
      and ms.status='active' and ms.provider='twilio'
      and ms.provider_service_sid is not null and cp.profile_type='toll_free_verification'
      and cp.status='approved' and cp.provider_status='TWILIO_APPROVED'
      and cp.restriction is null and 'CUSTOMER_CARE'=any(cp.use_case_categories))
    then return 'sender_not_ready';end if;
  return 'inert_intent_only';
end $$;
revoke all on function connect_baseline_private.website_automation_ack_reason(uuid,uuid,timestamptz)
  from public,anon,authenticated,service_role;

-- Same eligibility predicate for the UI and the locked write. Multiple
-- received events are ambiguous; require exactly one verified fresh receipt.
create function connect_baseline_private.website_automation_receipt(p_client uuid,p_inquiry uuid)
returns uuid language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select case when count(*)=1 then (array_agg(e.id))[1] else null end
 from public.inquiries l
 join connect_baseline_private.website_automation_settings cfg on cfg.client_id=l.client_id and cfg.enabled
 join public.inquiry_sources s on s.id=l.source_id and s.client_id=l.client_id and s.enabled and s.kind='website_form'
 join public.inquiry_events e on e.client_id=l.client_id and e.inquiry_id=l.id
 where l.id=p_inquiry and l.client_id=p_client and e.kind='received' and e.actor_kind='website' and e.to_status='new'
   and l.source_id=any(cfg.source_ids)
   and e.created_at>=cfg.effective_from and l.received_at>=cfg.effective_from
   and e.created_at<=statement_timestamp() and l.received_at<=statement_timestamp()
   and abs(extract(epoch from e.created_at-l.received_at))<=60
   and e.created_at>=statement_timestamp()-interval '24 hours'
   and nullif(l.submission_id,'') is not null and nullif(l.payload_sha256,'') is not null
$$;
revoke all on function connect_baseline_private.website_automation_receipt(uuid,uuid)
 from public,anon,authenticated,service_role;

create function public.connect_bhg_website_automation_classify(
  p_client uuid,p_inquiry uuid,p_receipt uuid,p_category text,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  actor uuid; owner_id uuid; lead public.inquiries%rowtype;
  cfg connect_baseline_private.website_automation_settings%rowtype;
  prev connect_baseline_private.website_automation_reviews%rowtype;
  receipt public.inquiry_events%rowtype;
  assignment_rev integer; reason text; due timestamptz;
begin
  actor:=connect_baseline_private.website_automation_manager(p_client);
  if p_request is null or p_receipt is null or p_category is null or
    p_category not in ('customer_inquiry','vendor','test','spam')
    then raise exception 'invalid_classification' using errcode='22023';end if;
  select * into cfg from connect_baseline_private.website_automation_settings where client_id=p_client and enabled for share;
  if not found then raise exception 'website_automation_disabled' using errcode='42501';end if;
  select * into lead from public.inquiries where id=p_inquiry and client_id=p_client for update;
  if not found then raise exception 'website_automation_unavailable' using errcode='42501';end if;
  select * into prev from connect_baseline_private.website_automation_reviews where client_id=p_client and inquiry_id=p_inquiry;
  if found then
    if (prev.receipt_event_id,prev.category,prev.request_id) is distinct from (p_receipt,p_category,p_request)
      then raise exception 'classification_already_recorded' using errcode='40001';end if;
    return jsonb_build_object('duplicate',true,'category',prev.category,'due_at',prev.followup_due_at,
      'acknowledgment','not_sent');
  end if;
  if connect_baseline_private.website_automation_receipt(p_client,p_inquiry) is distinct from p_receipt then
    raise exception 'receipt_not_eligible' using errcode='22023';
  end if;
  select * into receipt from public.inquiry_events where id=p_receipt and client_id=p_client and inquiry_id=p_inquiry;
  if not found then raise exception 'receipt_not_eligible' using errcode='22023';end if;
  if p_category='customer_inquiry' then
    if lead.status<>'new' or concat_ws(' ',lead.name,lead.message) ~* '(test[[:space:]-]+only|internal[[:space:]-]+test)'
      or exists(select 1 from connect_private.latest_review r where r.client_id=p_client
          and r.inquiry_id=p_inquiry and r.kind in ('test','linked')) then
      raise exception 'buyer_classification_held' using errcode='22023';
    end if;
    if exists(select 1 from public.communication_messages m where m.client_id=p_client
      and m.direction='inbound' and m.from_e164=lead.phone_e164 and m.created_at>=receipt.created_at)
      then raise exception 'already_replied_review_manually' using errcode='22023';end if;
    if exists(select 1 from public.communication_consents c where c.client_id=p_client
      and c.phone_e164=lead.phone_e164 and c.status='opted_out')
      then raise exception 'opt_out_review_manually' using errcode='22023';end if;
    select a.revision,a.assigned_member_id into assignment_rev,owner_id
      from connect_baseline_private.lead_assignments a where a.client_id=p_client and a.inquiry_id=p_inquiry
      order by a.revision desc limit 1;
    assignment_rev:=coalesce(assignment_rev,0);
    if owner_id is null then
      select m.id into owner_id from connect_baseline_private.staff_members m
      join connect_baseline_private.bhg_staff_pilot b on b.client_id=m.client_id and b.manager_portal_user_id=m.legacy_manager_portal_id
      where m.client_id=p_client and m.active and m.role='manager' and connect_baseline_private.bhg_staff_member_valid(m.id)
      for share of m,b;
      if owner_id is null then raise exception 'manager_unavailable' using errcode='42501';end if;
      -- Stable receipt identity, original expected revision; existing canonical
      -- assignment RPC checks role, tenant and revisions. All writes atomic.
      perform connect_baseline_private.assign_lead(p_client,p_inquiry,owner_id,assignment_rev,p_receipt);
      assignment_rev:=assignment_rev+1;
    elsif not exists(select 1 from connect_baseline_private.staff_members m where m.id=owner_id and m.client_id=p_client and m.active
      and connect_baseline_private.bhg_staff_member_valid(m.id)) then
      raise exception 'assignment_requires_manual_review' using errcode='42501';
    end if;
    due:=receipt.created_at+interval '60 minutes';
    reason:=connect_baseline_private.website_automation_ack_reason(p_client,p_inquiry,receipt.created_at);
  else reason:='not_buyer';end if;
  insert into connect_baseline_private.website_automation_reviews(client_id,inquiry_id,receipt_event_id,request_id,actor_member_id,
    category,owner_member_id,assignment_revision,receipt_at,followup_due_at,ack_intent,ack_reason)
  values(p_client,p_inquiry,p_receipt,p_request,actor,p_category,owner_id,assignment_rev,receipt.created_at,due,
    reason='inert_intent_only',reason);
  return jsonb_build_object('duplicate',false,'category',p_category,'due_at',due,
    'ack_intent',reason='inert_intent_only','ack_reason',reason,'acknowledgment','not_sent');
end $$;
revoke all on function public.connect_bhg_website_automation_classify(uuid,uuid,uuid,text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_automation_classify(uuid,uuid,uuid,text,uuid) to authenticated;

-- A status view dynamically holds a previously created intent/reminder when
-- the lead changed or recipient replied/stopped. It never sends. Manager-only.
create function public.connect_bhg_website_automation_status(p_client uuid,p_inquiry uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare r connect_baseline_private.website_automation_reviews%rowtype; current_reason text; l public.inquiries%rowtype; current_assignment integer; fresh_receipt uuid;
begin
  perform connect_baseline_private.website_automation_manager(p_client);
  select * into l from public.inquiries where id=p_inquiry and client_id=p_client;
  if not found then raise exception 'website_automation_unavailable' using errcode='42501';end if;
  select * into r from connect_baseline_private.website_automation_reviews where client_id=p_client and inquiry_id=p_inquiry;
  if not found then
    if not exists(select 1 from connect_baseline_private.website_automation_settings where client_id=p_client and enabled)
      then return jsonb_build_object('state','disabled'); end if;
    fresh_receipt:=connect_baseline_private.website_automation_receipt(p_client,p_inquiry);
    if fresh_receipt is null then return jsonb_build_object('state','not_eligible');end if;
    return jsonb_build_object('state','not_classified','receipt_id',fresh_receipt);
  end if;
  current_reason:=connect_baseline_private.website_automation_ack_reason(p_client,p_inquiry,r.receipt_at);
  select coalesce(max(revision),0) into current_assignment from connect_baseline_private.lead_assignments
    where client_id=p_client and inquiry_id=p_inquiry;
  if r.assignment_revision is not null and current_assignment<>r.assignment_revision then
    current_reason:='assignment_changed';
  elsif r.owner_member_id is not null and not connect_baseline_private.bhg_staff_member_valid(r.owner_member_id) then
    current_reason:='assignee_inactive';
  end if;
  return jsonb_build_object('category',r.category,'owner_id',r.owner_member_id,'due_at',r.followup_due_at,
    'followup_state',case when r.followup_due_at is null then 'none'
      when current_reason in ('disabled','lead_not_new','test_or_linked','opted_out','inbound_reply_received','outbound_already_attempted','source_or_activation_changed','assignment_changed','assignee_inactive') then 'held'
      when current_reason='outbound_attempt_failed' then 'needs_manual_response'
      when clock_timestamp()>=r.followup_due_at then 'due' else 'scheduled' end,
    'ack_intent',r.ack_intent and current_reason='inert_intent_only',
    'ack_reason',case when r.category<>'customer_inquiry' then 'not_buyer' when not r.ack_intent and current_reason='inert_intent_only' then r.ack_reason else current_reason end,
    'acknowledgment','not_sent');
end $$;
revoke all on function public.connect_bhg_website_automation_status(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_automation_status(uuid,uuid) to authenticated;

-- Existing manager lead queue has the canonical names/assignment, so this
-- bounded work list returns IDs and status only, with no contact information.
create function public.connect_bhg_website_automation_queue(p_client uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare rows jsonb;
begin
  perform connect_baseline_private.website_automation_manager(p_client);
  if not exists(select 1 from connect_baseline_private.website_automation_settings where client_id=p_client and enabled)
    then return jsonb_build_object('state','disabled'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('inquiry_id',i.id,'review',public.connect_bhg_website_automation_status(p_client,i.id))
    order by i.received_at desc),'[]'::jsonb) into rows
  from (select l.id,l.received_at from public.inquiries l
    left join connect_baseline_private.website_automation_reviews r on r.client_id=l.client_id and r.inquiry_id=l.id
    where l.client_id=p_client and l.status='new'
      and (r.followup_due_at is not null or (r.inquiry_id is null
        and connect_baseline_private.website_automation_receipt(p_client,l.id) is not null))
    order by l.received_at desc limit 50) i;
  return jsonb_build_object('state','ready','limit',50,'rows',rows);
end $$;
revoke all on function public.connect_bhg_website_automation_queue(uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_automation_queue(uuid) to authenticated;
