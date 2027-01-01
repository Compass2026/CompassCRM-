-- PRIVATE CANDIDATE. Additive, disabled unless exact approved config exists.
-- No scheduler, trigger, provider call or settings row. A service-only worker
-- may reserve a single customer-care receipt after manager review. Dispatch
-- uses the canonical pending SMS ledger and status webhook, never a fabricated
-- human identity. Any uncertain or failed provider outcome stays held.
create table connect_baseline_private.website_ack_dispatch_settings(
 client_id uuid primary key references public.clients(id),
 enabled boolean not null default false,
 effective_from timestamptz not null,
 source_ids uuid[] not null check(cardinality(source_ids)>0),
 template_version text not null,
 template_body text not null check(length(btrim(template_body)) between 1 and 480),
 sender_verified_until timestamptz not null
);
create table connect_baseline_private.website_ack_dispatch_attempts(
 client_id uuid not null, inquiry_id uuid not null, receipt_event_id uuid not null unique,
 message_id uuid not null unique, template_version text not null,
 sender_number_id uuid not null, provider_account_sid text not null, provider_service_sid text not null,
 reserved_at timestamptz not null default clock_timestamp(),
 dispatch_started_at timestamptz,
 primary key(client_id,inquiry_id),
 foreign key(client_id,inquiry_id) references connect_baseline_private.website_automation_reviews(client_id,inquiry_id),
 foreign key(message_id) references public.communication_messages(id)
);
alter table connect_baseline_private.website_ack_dispatch_settings enable row level security;
alter table connect_baseline_private.website_ack_dispatch_attempts enable row level security;
revoke all on connect_baseline_private.website_ack_dispatch_settings,connect_baseline_private.website_ack_dispatch_attempts from public,anon,authenticated,service_role;

create function public.connect_bhg_website_ack_reserve(p_client uuid,p_inquiry uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
 cfg connect_baseline_private.website_automation_settings%rowtype;
 dispatch connect_baseline_private.website_ack_dispatch_settings%rowtype;
 rev connect_baseline_private.website_automation_reviews%rowtype;
 lead public.inquiries%rowtype;
 phone text; contact uuid; conv uuid; msg uuid;
 sender record; consent uuid; previous uuid;
begin
 if public.communication_caller()<>'service' then raise exception 'website_ack_service_only' using errcode='42501'; end if;
 perform connect_baseline_private.lock_bhg_staff_pilot(p_client);
 select * into cfg from connect_baseline_private.website_automation_settings where client_id=p_client and enabled for share;
 select * into dispatch from connect_baseline_private.website_ack_dispatch_settings where client_id=p_client and enabled for share;
 if cfg.client_id is null or dispatch.client_id is null or dispatch.sender_verified_until<=clock_timestamp() or dispatch.template_version is distinct from cfg.ack_template_version then return jsonb_build_object('state','held','reason','dispatch_disabled_or_unverified');end if;
 select phone_e164 into phone from public.inquiries where client_id=p_client and id=p_inquiry;
 if phone is null then return jsonb_build_object('state','held','reason','no_phone');end if;
 -- Same per-recipient lock used by the actual Twilio inbound/STOP path.
 perform pg_advisory_xact_lock(hashtextextended('compass.comm_contact:'||p_client::text||phone,0));
 select * into lead from public.inquiries where client_id=p_client and id=p_inquiry for update;
 select * into rev from connect_baseline_private.website_automation_reviews where client_id=p_client and inquiry_id=p_inquiry for share;
 if not found or rev.category<>'customer_inquiry' or not rev.ack_intent or rev.receipt_at<dispatch.effective_from or rev.classified_at<dispatch.effective_from or rev.receipt_at<clock_timestamp()-interval '60 minutes' or lead.status<>'new' or lead.phone_e164 is distinct from phone or not (lead.source_id=any(dispatch.source_ids)) then return jsonb_build_object('state','held','reason','not_fresh_review');end if;
 select message_id into previous from connect_baseline_private.website_ack_dispatch_attempts where client_id=p_client and inquiry_id=p_inquiry;
 if found then return jsonb_build_object('state','already_reserved','message_id',previous);end if;
 if not exists(select 1 from connect_baseline_private.bhg_staff_pilot where client_id=p_client and enabled) or not exists(select 1 from public.clients c join public.crm_lite_settings s on s.client_id=c.id where c.id=p_client and c.status in ('active','launching') and s.enabled and s.workspace_enabled) or rev.owner_member_id is null or not connect_baseline_private.bhg_staff_member_valid(rev.owner_member_id) or rev.assignment_revision is distinct from (select max(revision) from connect_baseline_private.lead_assignments where client_id=p_client and inquiry_id=p_inquiry) or connect_baseline_private.website_automation_receipt(p_client,p_inquiry) is distinct from rev.receipt_event_id then return jsonb_build_object('state','held','reason','assignment_or_receipt_changed');end if;
 -- Lock current care record before reevaluating exact form consent and STOP.
 select id into consent from public.communication_consents where client_id=p_client and phone_e164=phone and consent_type='sms_customer_care' and status='granted' and contact_id=lead.contact_id for update;
 if not found then return jsonb_build_object('state','held','reason','no_current_consent');end if;
 if connect_baseline_private.website_automation_ack_reason(p_client,p_inquiry,rev.receipt_at)<>'inert_intent_only' then return jsonb_build_object('state','held','reason','consent_sender_or_response_changed');end if;
 -- The lead's own number must belong to its tenant-specific exact contact.
 select id into contact from public.contacts where client_id=p_client and id=lead.contact_id and phone_e164=phone for share;
 if not found then return jsonb_build_object('state','held','reason','contact_mismatch');end if;
 select n.id,n.phone_number_e164,a.provider_account_sid,ms.provider_service_sid into sender
 from public.communication_numbers n join public.communication_accounts a on a.id=n.communication_account_id and a.client_id=n.client_id
 join public.communication_messaging_services ms on ms.id=n.messaging_service_id and ms.client_id=n.client_id and ms.communication_account_id=a.id
 where n.client_id=p_client and n.id=cfg.sender_number_id and n.status='active' and n.is_primary and n.sms_enabled and n.number_type='toll_free' and n.provider='twilio' and a.status='active' and a.provider='twilio' and ms.status='active' and ms.provider='twilio' and ms.provider_service_sid is not null for share of n,a,ms;
 if not found then return jsonb_build_object('state','held','reason','sender_changed');end if;
 perform set_config('compass.communications_write','on',true);
 insert into public.communication_conversations(client_id,contact_id,communication_number_id,channel,status,last_message_at,last_message_preview,last_direction,unread_count)
 values(p_client,contact,sender.id,'sms','open',clock_timestamp(),left(dispatch.template_body,160),'outbound',0)
 on conflict(client_id,contact_id,communication_number_id,channel) do update set status='open',last_message_at=excluded.last_message_at,last_message_preview=excluded.last_message_preview,last_direction='outbound' returning id into conv;
 -- Unique stable request identity = receipt ID. No human sender attribution.
 insert into public.communication_messages(client_id,conversation_id,provider,request_id,direction,from_e164,to_e164,body,provider_status,sent_by,client_actor_id,inquiry_id,status_updated_at)
 values(p_client,conv,'twilio',rev.receipt_event_id,'outbound',sender.phone_number_e164,phone,dispatch.template_body,'pending',null,null,p_inquiry,clock_timestamp()) returning id into msg;
 perform set_config('compass.communications_write','',true);
 insert into connect_baseline_private.website_ack_dispatch_attempts(client_id,inquiry_id,receipt_event_id,message_id,template_version,sender_number_id,provider_account_sid,provider_service_sid) values(p_client,p_inquiry,rev.receipt_event_id,msg,dispatch.template_version,sender.id,sender.provider_account_sid,sender.provider_service_sid);
 return jsonb_build_object('state','reserved','message_id',msg,'to',phone,'from',sender.phone_number_e164,'account_sid',sender.provider_account_sid,'messaging_service_sid',sender.provider_service_sid,'body',dispatch.template_body);
end $$;
revoke all on function public.connect_bhg_website_ack_reserve(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_ack_reserve(uuid,uuid) to service_role;

-- The existing manager view must distinguish system acknowledgments from human response.
create or replace function public.connect_bhg_website_automation_status(p_client uuid,p_inquiry uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare r connect_baseline_private.website_automation_reviews%rowtype; current_reason text; l public.inquiries%rowtype; current_assignment integer; fresh_receipt uuid; system_ack record; ack_state text:='not_sent';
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
  -- A system-generated acknowledgment is not a human response. A pending or
  -- delivered receipt must leave the human response deadline visible. Failures
  -- need manual response, never a retry. Any actual independent send/reply or
  -- suppression still wins (and the original follow-up holds remain intact).
  select m.id,m.provider_status into system_ack
    from connect_baseline_private.website_ack_dispatch_attempts a join public.communication_messages m on m.id=a.message_id and m.client_id=a.client_id and m.inquiry_id=a.inquiry_id
    where a.client_id=p_client and a.inquiry_id=p_inquiry;
  if found then
    ack_state:=case when system_ack.provider_status='delivered' then 'delivered'
      when system_ack.provider_status in ('failed','undelivered') then 'failed'
      when system_ack.provider_status in ('sent','queued','accepted','sending') then 'submitted'
      else 'pending' end;
    if current_reason in ('outbound_attempt_failed','outbound_already_attempted') and not exists(
      select 1 from public.communication_messages m where m.client_id=p_client and m.direction='outbound' and m.to_e164=l.phone_e164 and m.created_at>=r.receipt_at and m.id<>system_ack.id) then
        current_reason:=case when ack_state='failed' then 'outbound_attempt_failed' else 'system_ack_not_human_response' end;
    end if;
  end if;
  return jsonb_build_object('category',r.category,'owner_id',r.owner_member_id,'due_at',r.followup_due_at,
    'followup_state',case when r.followup_due_at is null then 'none'
      when current_reason in ('disabled','lead_not_new','test_or_linked','opted_out','inbound_reply_received','outbound_already_attempted','source_or_activation_changed','assignment_changed','assignee_inactive') then 'held'
      when current_reason='outbound_attempt_failed' then 'needs_manual_response'
      when clock_timestamp()>=r.followup_due_at then 'due' else 'scheduled' end,
    'ack_intent',ack_state='not_sent' and r.ack_intent and current_reason='inert_intent_only',
    'ack_reason',case when r.category<>'customer_inquiry' then 'not_buyer' when not r.ack_intent and current_reason='inert_intent_only' then r.ack_reason else current_reason end,
    'acknowledgment',ack_state);
end $$;
revoke all on function public.connect_bhg_website_automation_status(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_automation_status(uuid,uuid) to authenticated;


-- Bounded list for exactly one selected tenant; all writes still go through
-- the service-only reservation RPC (which rechecks every condition).
create function public.connect_bhg_website_ack_candidates(p_client uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if public.communication_caller()<>'service' then raise exception 'website_ack_service_only' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(x.inquiry_id),'[]'::jsonb) from (
  select r.inquiry_id from connect_baseline_private.website_automation_reviews r
  join connect_baseline_private.website_ack_dispatch_settings d on d.client_id=r.client_id and d.enabled and d.sender_verified_until>clock_timestamp()
  join connect_baseline_private.website_automation_settings w on w.client_id=r.client_id and w.enabled and w.ack_template_version=d.template_version
  join public.inquiries i on i.client_id=r.client_id and i.id=r.inquiry_id and i.status='new' and i.source_id=any(d.source_ids)
  where r.client_id=p_client and r.category='customer_inquiry' and r.ack_intent and r.receipt_at>=d.effective_from and r.classified_at>=d.effective_from and r.receipt_at>=clock_timestamp()-interval '60 minutes'
  and not exists(select 1 from connect_baseline_private.website_ack_dispatch_attempts a where a.client_id=r.client_id and a.inquiry_id=r.inquiry_id)
  and connect_baseline_private.website_automation_ack_reason(r.client_id,r.inquiry_id,r.receipt_at)='inert_intent_only'
  order by r.receipt_at limit 10
 ) x);
end $$;
revoke all on function public.connect_bhg_website_ack_candidates(uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_ack_candidates(uuid) to service_role;

-- One-shot final fence after credential resolution, just before provider call.
-- The live provider's Advanced Opt-Out is the final external guard if STOP
-- arrives after transaction commit. A blocked or ambiguous fence never retries.
create function public.connect_bhg_website_ack_fence(p_client uuid,p_inquiry uuid,p_message uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare a connect_baseline_private.website_ack_dispatch_attempts%rowtype;
 d connect_baseline_private.website_ack_dispatch_settings%rowtype;
 w connect_baseline_private.website_automation_settings%rowtype;
 r connect_baseline_private.website_automation_reviews%rowtype;
 l public.inquiries%rowtype; m public.communication_messages%rowtype; phone text;
begin
 if public.communication_caller()<>'service' then raise exception 'website_ack_service_only' using errcode='42501';end if;
 perform connect_baseline_private.lock_bhg_staff_pilot(p_client);
 select * into w from connect_baseline_private.website_automation_settings where client_id=p_client and enabled for share;
 select * into d from connect_baseline_private.website_ack_dispatch_settings where client_id=p_client and enabled and sender_verified_until>clock_timestamp() for share;
 if w.client_id is null or d.client_id is null or w.ack_template_version is distinct from d.template_version then return jsonb_build_object('allowed',false);end if;
 select phone_e164 into phone from public.inquiries where client_id=p_client and id=p_inquiry;
 if phone is null then return jsonb_build_object('allowed',false);end if;
 perform pg_advisory_xact_lock(hashtextextended('compass.comm_contact:'||p_client::text||phone,0));
 select * into l from public.inquiries where client_id=p_client and id=p_inquiry for update;
 select * into a from connect_baseline_private.website_ack_dispatch_attempts where client_id=p_client and inquiry_id=p_inquiry and message_id=p_message for update;
 if not found or a.dispatch_started_at is not null or a.template_version is distinct from d.template_version or a.reserved_at<clock_timestamp()-interval '2 minutes' then return jsonb_build_object('allowed',false);end if;
 select * into r from connect_baseline_private.website_automation_reviews where client_id=p_client and inquiry_id=p_inquiry for share;
 if not found or r.category<>'customer_inquiry' or not r.ack_intent or r.receipt_at<d.effective_from or r.receipt_at<clock_timestamp()-interval '60 minutes' or l.phone_e164 is distinct from phone or l.status<>'new' or not (l.source_id=any(d.source_ids)) or connect_baseline_private.website_automation_receipt(p_client,p_inquiry) is distinct from a.receipt_event_id then return jsonb_build_object('allowed',false);end if;
 if r.owner_member_id is null or not connect_baseline_private.bhg_staff_member_valid(r.owner_member_id) or r.assignment_revision is distinct from (select max(revision) from connect_baseline_private.lead_assignments where client_id=p_client and inquiry_id=p_inquiry) then return jsonb_build_object('allowed',false);end if;
 perform 1 from public.communication_consents where client_id=p_client and phone_e164=phone for update;
 if exists(select 1 from public.communication_consents where client_id=p_client and phone_e164=phone and status='opted_out') or not exists(select 1 from public.communication_consents c join public.inquiry_events e on e.client_id=c.client_id and e.detail->>'consent_id'=c.id::text where e.client_id=p_client and e.inquiry_id=p_inquiry and e.kind='sms_consent' and e.actor_kind='website' and e.detail->>'outcome' in ('granted','already_granted') and e.detail->>'disclosure_version'=w.disclosure_version and c.contact_id=l.contact_id and c.phone_e164=phone and c.consent_type='sms_customer_care' and c.status='granted' and c.disclosure_version=w.disclosure_version and c.revoked_at is null and c.consented_at is not null) then return jsonb_build_object('allowed',false);end if;
 if exists(select 1 from public.communication_messages cm where cm.client_id=p_client and cm.id<>p_message and cm.created_at>=r.receipt_at and ((cm.direction='inbound' and cm.from_e164=phone) or (cm.direction='outbound' and cm.to_e164=phone))) then return jsonb_build_object('allowed',false);end if;
 if exists(select 1 from connect_private.latest_review x where x.client_id=p_client and x.inquiry_id=p_inquiry and x.kind in ('test','linked')) or exists(select 1 from public.inquiries i where i.client_id=p_client and i.id<>p_inquiry and i.contact_id=l.contact_id and i.status='new' and i.received_at>=w.effective_from) then return jsonb_build_object('allowed',false);end if;
 select * into m from public.communication_messages where id=p_message and client_id=p_client and inquiry_id=p_inquiry and provider_status='pending' and provider_message_sid is null and request_id=a.receipt_event_id and sent_by is null and client_actor_id is null and to_e164=phone and body=d.template_body for update;
 if not found then return jsonb_build_object('allowed',false);end if;
 if not exists(select 1 from public.clients c join public.crm_lite_settings cs on cs.client_id=c.id and cs.enabled and cs.workspace_enabled join public.client_communication_settings s on s.client_id=c.id and s.enabled and s.outbound_enabled join public.communication_numbers n on n.client_id=c.id and n.id=w.sender_number_id and n.id=a.sender_number_id and n.phone_number_e164=m.from_e164 and n.status='active' and n.sms_enabled and n.is_primary and n.number_type='toll_free' and n.provider='twilio' join public.communication_accounts ac on ac.client_id=c.id and ac.id=n.communication_account_id and ac.status='active' and ac.provider='twilio' and ac.provider_account_sid=a.provider_account_sid join public.communication_messaging_services ms on ms.client_id=c.id and ms.id=n.messaging_service_id and ms.communication_account_id=ac.id and ms.status='active' and ms.provider='twilio' and ms.provider_service_sid=a.provider_service_sid join public.communication_compliance_profiles cp on cp.client_id=c.id and cp.communication_number_id=n.id and cp.communication_account_id=ac.id and cp.profile_type='toll_free_verification' and cp.status='approved' and cp.provider_status='TWILIO_APPROVED' and cp.restriction is null and 'CUSTOMER_CARE'=any(cp.use_case_categories) where c.id=p_client and c.status in ('active','launching')) then return jsonb_build_object('allowed',false);end if;
 update connect_baseline_private.website_ack_dispatch_attempts set dispatch_started_at=clock_timestamp() where client_id=p_client and inquiry_id=p_inquiry and message_id=p_message and dispatch_started_at is null;
 return jsonb_build_object('allowed',found);
end $$;
revoke all on function public.connect_bhg_website_ack_fence(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_ack_fence(uuid,uuid,uuid) to service_role;
