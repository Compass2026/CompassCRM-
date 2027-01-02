-- Separate owner-authorized, expiring test receipt. No customer dispatch setting,
-- no scheduler, no new inquiry or assignment, no consent status mutation.
create table connect_baseline_private.website_ack_test_authorizations(
 id uuid primary key, client_id uuid not null references public.clients(id),
 inquiry_id uuid not null, source_id uuid not null, receipt_id uuid not null,
 test_marker text not null check(length(test_marker) between 8 and 100),
 phone_digest bytea not null, token_digest bytea not null unique,
 approval_ref text not null unique, approved_at timestamptz not null,
 expires_at timestamptz not null check(expires_at>approved_at and expires_at<=approved_at+interval '15 minutes'),
 sender_number_id uuid not null, account_id uuid not null, profile_id uuid not null,
 provider_account_sid text not null, provider_service_sid text not null,
 template_body text not null check(length(btrim(template_body)) between 1 and 480),
 message_id uuid unique references public.communication_messages(id),
 reserved_at timestamptz, dispatch_started_at timestamptz,
 foreign key(inquiry_id,client_id) references public.inquiries(id,client_id)
);
alter table connect_baseline_private.website_ack_test_authorizations enable row level security;
revoke all on connect_baseline_private.website_ack_test_authorizations from public,anon,authenticated,service_role;
-- Exact sender/receipt/recipient validation shared by reserve and final fence.
create function connect_baseline_private.website_ack_test_ticket(p_id uuid,p_token text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare t connect_baseline_private.website_ack_test_authorizations%rowtype; l public.inquiries%rowtype; n record; contact uuid;
begin
 if public.communication_caller()<>'service' then raise exception 'test_service_only' using errcode='42501';end if;
 if length(coalesce(p_token,''))<>64 then return null;end if;
 select * into t from connect_baseline_private.website_ack_test_authorizations where id=p_id and token_digest=extensions.digest(p_token,'sha256') and approved_at<=clock_timestamp() and expires_at>clock_timestamp() for update;
 if not found then return null;end if;
 select * into l from public.inquiries where id=t.inquiry_id and client_id=t.client_id and source_id=t.source_id and upper(name) like '%TEST%' and position(t.test_marker in message)>0 and phone_e164 is not null and extensions.digest(phone_e164,'sha256')=t.phone_digest;
 if not found then return null;end if;
 -- Shared per-recipient lock used by real STOP/inbound path. Recheck the
 -- exact current contact and refusal state after acquiring it.
 perform pg_advisory_xact_lock(hashtextextended('compass.comm_contact:'||t.client_id::text||l.phone_e164,0));
 select * into l from public.inquiries where id=t.inquiry_id and client_id=t.client_id and source_id=t.source_id and upper(name) like '%TEST%' and position(t.test_marker in message)>0 and phone_e164 is not null and extensions.digest(phone_e164,'sha256')=t.phone_digest for share;
 if not found then return null;end if;
 select id into contact from public.contacts where id=l.contact_id and client_id=t.client_id and phone_e164=l.phone_e164 for share;
 if not found or not exists(select 1 from public.inquiry_events e where e.id=t.receipt_id and e.client_id=t.client_id and e.inquiry_id=t.inquiry_id and e.kind='received' and e.actor_kind='website') then return null;end if;
 if exists(select 1 from connect_baseline_private.website_automation_reviews r where r.client_id=t.client_id and r.inquiry_id=t.inquiry_id and r.category='customer_inquiry') or exists(select 1 from connect_baseline_private.lead_assignments a where a.client_id=t.client_id and a.inquiry_id=t.inquiry_id) then return null;end if;
 perform 1 from public.communication_consents where client_id=t.client_id and phone_e164=l.phone_e164 for update;
 if exists(select 1 from public.communication_consents where client_id=t.client_id and phone_e164=l.phone_e164 and status='opted_out') then return null;end if;
 if exists(select 1 from public.communication_messages m where m.client_id=t.client_id and m.id is distinct from t.message_id and m.created_at>=t.approved_at and ((m.direction='inbound' and m.from_e164=l.phone_e164) or (m.direction='outbound' and m.to_e164=l.phone_e164))) then return null;end if;
 -- The customer workflow must stay disabled. No backlog or activation.
 if exists(select 1 from connect_baseline_private.website_ack_dispatch_settings d where d.client_id=t.client_id and d.enabled) then return null;end if;
 select num.id,num.phone_number_e164,a.provider_account_sid,ms.provider_service_sid into n
 from public.communication_numbers num join public.communication_accounts a on a.id=num.communication_account_id and a.client_id=num.client_id
 join public.communication_messaging_services ms on ms.id=num.messaging_service_id and ms.client_id=num.client_id and ms.communication_account_id=a.id
 join public.communication_compliance_profiles cp on cp.id=t.profile_id and cp.client_id=num.client_id and cp.communication_number_id=num.id and cp.communication_account_id=a.id
 join public.client_communication_settings cs on cs.client_id=num.client_id and cs.enabled and cs.outbound_enabled
 join public.clients c on c.id=num.client_id and c.status in ('active','launching')
 where num.client_id=t.client_id and num.id=t.sender_number_id and a.id=t.account_id and a.provider_account_sid=t.provider_account_sid and ms.provider_service_sid=t.provider_service_sid and num.status='active' and num.is_primary and num.sms_enabled and num.number_type='toll_free' and num.provider='twilio' and a.status='active' and a.provider='twilio' and ms.status='active' and ms.provider='twilio' and ms.provider_service_sid is not null and cp.profile_type='toll_free_verification' and cp.status='approved' and cp.provider_status='TWILIO_APPROVED' and cp.restriction is null and 'CUSTOMER_CARE'=any(cp.use_case_categories) for share of num,a,ms,cp,cs,c;
 if not found then return null;end if;
 return jsonb_build_object('client_id',t.client_id,'contact',contact,'to',l.phone_e164,'from',n.phone_number_e164,'sender_number_id',n.id,'account_sid',n.provider_account_sid,'messaging_service_sid',n.provider_service_sid,'body',t.template_body);
end $$;
revoke all on function connect_baseline_private.website_ack_test_ticket(uuid,text) from public,anon,authenticated,service_role;
create function public.connect_bhg_ack_test_reserve(p_test uuid,p_token text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare t connect_baseline_private.website_ack_test_authorizations%rowtype; j jsonb; conv uuid; msg uuid;
begin
 if public.communication_caller()<>'service' then raise exception 'test_service_only' using errcode='42501';end if;
 j:=connect_baseline_private.website_ack_test_ticket(p_test,p_token);if j is null then return jsonb_build_object('state','held');end if;
 select * into t from connect_baseline_private.website_ack_test_authorizations where id=p_test for update;
 if t.message_id is not null then return jsonb_build_object('state','already_reserved','message_id',t.message_id);end if;
 perform set_config('compass.communications_write','on',true);
 insert into public.communication_conversations(client_id,contact_id,communication_number_id,channel,status,last_message_at,last_message_preview,last_direction,unread_count)
 values(t.client_id,(j->>'contact')::uuid,t.sender_number_id,'sms','open',clock_timestamp(),left(t.template_body,160),'outbound',0)
 on conflict(client_id,contact_id,communication_number_id,channel) do update set status='open',last_message_at=excluded.last_message_at,last_message_preview=excluded.last_message_preview,last_direction='outbound' returning id into conv;
 -- No actual lead ID/assignment or human sender; test authorization ID is
 -- canonical request ID. Separate test ledger links the existing TEST inquiry.
 insert into public.communication_messages(client_id,conversation_id,provider,request_id,direction,from_e164,to_e164,body,provider_status,sent_by,client_actor_id,inquiry_id,status_updated_at)
 values(t.client_id,conv,'twilio',t.id,'outbound',j->>'from',j->>'to',t.template_body,'pending',null,null,null,clock_timestamp()) returning id into msg;
 perform set_config('compass.communications_write','',true);
 update connect_baseline_private.website_ack_test_authorizations set message_id=msg,reserved_at=clock_timestamp() where id=p_test;
 return j||jsonb_build_object('state','reserved','message_id',msg);
end $$;
revoke all on function public.connect_bhg_ack_test_reserve(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_ack_test_reserve(uuid,text) to service_role;
create function public.connect_bhg_ack_test_fence(p_test uuid,p_token text,p_message uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare t connect_baseline_private.website_ack_test_authorizations%rowtype; j jsonb;
begin
 if public.communication_caller()<>'service' then raise exception 'test_service_only' using errcode='42501';end if;
 j:=connect_baseline_private.website_ack_test_ticket(p_test,p_token);if j is null then return jsonb_build_object('allowed',false);end if;
 select * into t from connect_baseline_private.website_ack_test_authorizations where id=p_test and message_id=p_message and dispatch_started_at is null and reserved_at>clock_timestamp()-interval '2 minutes' for update;
 if not found then return jsonb_build_object('allowed',false);end if;
 if not exists(select 1 from public.communication_messages m where m.id=p_message and m.client_id=t.client_id and m.request_id=t.id and m.inquiry_id is null and m.sent_by is null and m.client_actor_id is null and m.provider_status='pending' and m.provider_message_sid is null and m.direction='outbound' and m.from_e164=j->>'from' and m.to_e164=j->>'to' and m.body=t.template_body) then return jsonb_build_object('allowed',false);end if;
 update connect_baseline_private.website_ack_test_authorizations set dispatch_started_at=clock_timestamp() where id=p_test and dispatch_started_at is null;
 return jsonb_build_object('allowed',found);
end $$;
revoke all on function public.connect_bhg_ack_test_fence(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_ack_test_fence(uuid,text,uuid) to service_role;
