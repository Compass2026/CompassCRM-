-- Rehearsal only. No migration, live seed, secret, provider, new role/grant
-- on existing tables or deployed webhook. The internal agency scope is
-- deliberately distinct from client-owned communications and alerts.
create schema connect_service_sms_private;
revoke all on schema connect_service_sms_private from public,anon,authenticated,service_role;

create table connect_service_sms_private.bindings(
  id uuid primary key, tenant text not null, account_sid text not null unique check(account_sid ~ '^AC[0-9a-fA-F]{32}$'),
  service_sid text not null unique check(service_sid ~ '^MG[0-9a-fA-F]{32}$'),
  number text not null unique check(number ~ '^\+[1-9][0-9]{7,14}$'),
  inbound_url text not null check(inbound_url like 'https://%'),
  status_url text not null check(status_url like 'https://%'),
  inbound_enabled boolean not null default false,
  sender_verified boolean not null default false,
  send_enabled boolean not null default false,
  use_case text not null default 'client_service' check(use_case='client_service'),
  unique(id,tenant), check(not send_enabled or (sender_verified and inbound_enabled))
);
create unique index connect_service_sms_account_lower on connect_service_sms_private.bindings(lower(account_sid));
create unique index connect_service_sms_service_lower on connect_service_sms_private.bindings(lower(service_sid));
create table connect_service_sms_private.inbound(
  binding_id uuid not null, tenant text not null, sid text not null check(sid ~ '^SM[0-9A-F]{32}$'),
  sender text not null check(sender ~ '^\+[1-9][0-9]{7,14}$'), recipient text not null,
  body text not null check(length(body)<=4096),
  keyword text check(keyword in('STOP','START','HELP')), keyword_confirmed boolean not null,
  received_at timestamptz not null default clock_timestamp(),
  primary key(binding_id,sid), foreign key(binding_id,tenant) references connect_service_sms_private.bindings(id,tenant)
);
create table connect_service_sms_private.recipients(
  binding_id uuid not null, tenant text not null, phone text not null check(phone ~ '^\+[1-9][0-9]{7,14}$'),
  transport_blocked boolean not null default false, latest_stop_at timestamptz, written_at timestamptz, written_id uuid,
  primary key(binding_id,phone), foreign key(binding_id,tenant) references connect_service_sms_private.bindings(id,tenant),
  check((written_at is null)=(written_id is null))
);
create table connect_service_sms_private.written_evidence(
  id uuid primary key, binding_id uuid not null, tenant text not null, phone text not null,
  actor_id uuid not null, written_at timestamptz not null, evidence_ref text not null check(length(btrim(evidence_ref)) between 1 and 500),
  recorded_at timestamptz not null default clock_timestamp(),
  foreign key(binding_id,tenant) references connect_service_sms_private.bindings(id,tenant)
);
create table connect_service_sms_private.intents(
  id uuid primary key, binding_id uuid not null, tenant text not null, phone text not null,
  body text not null check(length(btrim(body)) between 1 and 1600),
  purpose text not null default 'client_service' check(purpose='client_service'),
  actor_id uuid not null, approved_at timestamptz not null default clock_timestamp(),
  written_id uuid not null references connect_service_sms_private.written_evidence(id),
  attempt_state text not null default 'approved' check(attempt_state in('approved','claimed','accepted','rejected','uncertain')),
  claimed_at timestamptz, provider_sid text check(provider_sid ~ '^SM[0-9A-F]{32}$'),
  provider_error text check(provider_error ~ '^[0-9]{1,12}$'),
  unique(binding_id,provider_sid), foreign key(binding_id,tenant) references connect_service_sms_private.bindings(id,tenant)
);
create table connect_service_sms_private.receipts(
  binding_id uuid not null, tenant text not null, sid text not null check(sid ~ '^SM[0-9A-F]{32}$'),
  sender text not null, recipient text not null check(recipient ~ '^\+[1-9][0-9]{7,14}$'),
  status text not null check(status in('accepted','queued','sending','sent','delivered','undelivered','failed','canceled')),
  error_code text not null default '' check(error_code='' or error_code ~ '^[0-9]{1,12}$'),
  received_at timestamptz not null default clock_timestamp(),
  primary key(binding_id,sid,sender,recipient,status,error_code),
  foreign key(binding_id,tenant) references connect_service_sms_private.bindings(id,tenant)
);
do $$declare r record; begin
 for r in select tablename from pg_tables where schemaname='connect_service_sms_private' loop
  execute format('alter table connect_service_sms_private.%I enable row level security',r.tablename);
  execute format('revoke all on connect_service_sms_private.%I from public,anon,authenticated,service_role',r.tablename);
 end loop;
end$$;

-- Recheck exact binding at the write boundary under lock; caller must already
-- have validated official signature, so no anonymous/authenticated access.
create function connect_service_sms_private.require_binding(p jsonb)
returns connect_service_sms_private.bindings language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare b connect_service_sms_private.bindings;
begin
 select * into b from connect_service_sms_private.bindings where id=(p->>'bindingId')::uuid
   and tenant=p->>'tenant' and lower(account_sid)=lower(p->>'accountSid')
   and lower(service_sid)=lower(p->>'serviceSid') and inbound_enabled for update;
 if b.id is null then raise exception 'binding_unavailable' using errcode='42501'; end if;
 return b;
end$$;

create function public.connect_service_sms_rehearsal_binding(p_account_sid text)
returns jsonb language sql security definer set search_path=pg_catalog,pg_temp as $$
 select jsonb_build_object('id',id,'tenant',tenant,'accountSid',account_sid,'serviceSid',service_sid,
   'number',number,'inboundUrl',inbound_url,'statusUrl',status_url,'inboundEnabled',inbound_enabled)
 from connect_service_sms_private.bindings where lower(account_sid)=lower(p_account_sid) and inbound_enabled
$$;

create function public.connect_service_sms_rehearsal_inbound(p jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare b connect_service_sms_private.bindings; v_at timestamptz; old connect_service_sms_private.inbound;
begin
 b:=connect_service_sms_private.require_binding(p);
 if p->>'to' is distinct from b.number then raise exception 'destination_mismatch' using errcode='42501'; end if;
 insert into connect_service_sms_private.inbound(binding_id,tenant,sid,sender,recipient,body,keyword,keyword_confirmed)
 values(b.id,b.tenant,p->>'sid',p->>'from',p->>'to',p->>'body',p->>'keyword',(p->>'keywordConfirmed')::boolean)
 on conflict(binding_id,sid) do nothing returning received_at into v_at;
 if v_at is null then
  select * into old from connect_service_sms_private.inbound where binding_id=b.id and sid=p->>'sid';
  if row(old.sender,old.recipient,old.body,old.keyword,old.keyword_confirmed) is distinct from
     row(p->>'from',p->>'to',p->>'body',p->>'keyword',(p->>'keywordConfirmed')::boolean)
  then raise exception 'conflicting_inbound_sid' using errcode='22023'; end if;
  return; -- provider replay never alters consent
 end if;
 insert into connect_service_sms_private.recipients(binding_id,tenant,phone)
 values(b.id,b.tenant,p->>'from') on conflict(binding_id,phone) do nothing;
 if p->>'keyword'='STOP' then
  update connect_service_sms_private.recipients set transport_blocked=true,latest_stop_at=v_at,written_at=null,written_id=null
   where binding_id=b.id and phone=p->>'from';
 elsif p->>'keyword'='START' and (p->>'keywordConfirmed')::boolean then
  update connect_service_sms_private.recipients set transport_blocked=false where binding_id=b.id and phone=p->>'from';
  -- Never populate written_at/id here. Even a confirmed START is transport only.
 end if;
end$$;

create function public.connect_service_sms_rehearsal_receipt(p jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare b connect_service_sms_private.bindings; v_at timestamptz;
begin
 b:=connect_service_sms_private.require_binding(p);
 if p->>'from' is distinct from b.number then raise exception 'sender_mismatch' using errcode='42501'; end if;
 insert into connect_service_sms_private.receipts(binding_id,tenant,sid,sender,recipient,status,error_code)
 values(b.id,b.tenant,p->>'sid',p->>'from',p->>'to',p->>'status',coalesce(p->>'errorCode',''))
 on conflict do nothing returning received_at into v_at;
 -- Duplicate receipt cannot overwrite subsequent written evidence. A new
 -- provider STOP rejection reblocks even if the intent's SID hasn't arrived.
 if v_at is not null and p->>'errorCode'='21610' then
  insert into connect_service_sms_private.recipients(binding_id,tenant,phone,transport_blocked,latest_stop_at)
   values(b.id,b.tenant,p->>'to',true,v_at)
  on conflict(binding_id,phone) do update set transport_blocked=true,latest_stop_at=excluded.latest_stop_at,written_at=null,written_id=null;
 end if;
end$$;

-- Rehearsal admin only, explicit internal agency binding, not a client portal
-- or staff role. Does not infer a prospect/contact or auto-enroll on inbound.
create function connect_service_sms_private.agency_admin(p_binding uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor uuid;
begin
 select t.id into actor from public.team_members t
  join connect_service_sms_private.bindings b on b.id=p_binding and b.tenant='compass-agency'
  where t.auth_user_id=auth.uid() and t.role='admin' for share of t;
 if actor is null then raise exception 'agency_admin_required' using errcode='42501'; end if;
 return actor;
end$$;

create function public.connect_service_sms_rehearsal_written(p_binding uuid,p_phone text,p_id uuid,p_at timestamptz,p_ref text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare a uuid; b connect_service_sms_private.bindings; r connect_service_sms_private.recipients;
begin
 a:=connect_service_sms_private.agency_admin(p_binding);
 select * into b from connect_service_sms_private.bindings where id=p_binding for update;
 select * into r from connect_service_sms_private.recipients where binding_id=p_binding and phone=p_phone for update;
 if r.phone is null or r.transport_blocked or p_at is null or p_at>clock_timestamp()
   or (r.latest_stop_at is not null and p_at<=r.latest_stop_at)
   or (r.written_at is not null and p_at<=r.written_at) then
   raise exception 'fresh_written_consent_required' using errcode='42501'; end if;
 insert into connect_service_sms_private.written_evidence(id,binding_id,tenant,phone,actor_id,written_at,evidence_ref)
 values(p_id,b.id,b.tenant,p_phone,a,p_at,p_ref);
 update connect_service_sms_private.recipients set written_at=p_at,written_id=p_id where binding_id=p_binding and phone=p_phone;
end$$;

create function public.connect_service_sms_rehearsal_approve(p_binding uuid,p_phone text,p_intent uuid,p_body text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare a uuid; b connect_service_sms_private.bindings; r connect_service_sms_private.recipients;
begin
 a:=connect_service_sms_private.agency_admin(p_binding);
 select * into b from connect_service_sms_private.bindings where id=p_binding for update;
 select * into r from connect_service_sms_private.recipients where binding_id=p_binding and phone=p_phone for update;
 if r.written_id is null or r.transport_blocked then raise exception 'service_consent_required' using errcode='42501'; end if;
 insert into connect_service_sms_private.intents(id,binding_id,tenant,phone,body,actor_id,written_id)
 values(p_intent,b.id,b.tenant,p_phone,p_body,a,r.written_id);
end$$;

create function public.connect_service_sms_rehearsal_claim(p_tenant text,p_intent uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare b connect_service_sms_private.bindings; i connect_service_sms_private.intents; r connect_service_sms_private.recipients;
begin
 -- All mutations/read gates lock binding before recipient/intent.
 select bb.* into b from connect_service_sms_private.bindings bb join connect_service_sms_private.intents ii on ii.binding_id=bb.id
  where ii.id=p_intent and ii.tenant=p_tenant and bb.tenant=p_tenant for update of bb;
 if b.id is null then return '{"kind":"blocked"}'::jsonb; end if;
 select * into i from connect_service_sms_private.intents where id=p_intent and binding_id=b.id for update;
 if i.attempt_state<>'approved' then return '{"kind":"already_claimed"}'::jsonb; end if;
 select * into r from connect_service_sms_private.recipients where binding_id=b.id and phone=i.phone for update;
 if not b.send_enabled or not b.sender_verified or not b.inbound_enabled or r.written_id is null
   or r.transport_blocked or r.written_id<>i.written_id
   or not exists(select 1 from public.team_members t where t.id=i.actor_id and t.role='admin') then
  return '{"kind":"blocked"}'::jsonb; end if;
 update connect_service_sms_private.intents set attempt_state='claimed',claimed_at=clock_timestamp() where id=i.id;
 return jsonb_build_object('kind','claimed','intent',jsonb_build_object('intentId',i.id,'bindingId',b.id,
   'tenant',b.tenant,'accountSid',b.account_sid,'serviceSid',b.service_sid,'number',b.number,'to',i.phone,'body',i.body,'statusUrl',b.status_url));
end$$;

create function public.connect_service_sms_rehearsal_finish(p_tenant text,p_intent uuid,p_outcome text,p_sid text,p_error text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare b connect_service_sms_private.bindings; i connect_service_sms_private.intents; v_at timestamptz;
begin
 select bb.* into b from connect_service_sms_private.bindings bb join connect_service_sms_private.intents ii on ii.binding_id=bb.id
  where ii.id=p_intent and ii.tenant=p_tenant and bb.tenant=p_tenant for update of bb;
 if b.id is null then raise exception 'foreign_intent' using errcode='42501'; end if;
 select * into i from connect_service_sms_private.intents where id=p_intent and binding_id=b.id for update;
 if i.attempt_state<>'claimed' then raise exception 'attempt_not_claimed' using errcode='42501'; end if;
 if p_outcome not in('accepted','rejected','uncertain') or
   (p_outcome='accepted' and (p_sid is null or p_sid !~ '^SM[0-9A-F]{32}$' or p_error is not null)) or
   (p_outcome='rejected' and (p_sid is not null or p_error is null or p_error !~ '^[0-9]{1,12}$')) or
   (p_outcome='uncertain' and (p_sid is not null or p_error is not null)) then
  raise exception 'invalid_provider_outcome' using errcode='22023'; end if;
 update connect_service_sms_private.intents set attempt_state=p_outcome,provider_sid=p_sid,provider_error=p_error where id=p_intent;
 if p_error='21610' then v_at:=clock_timestamp();
  update connect_service_sms_private.recipients set transport_blocked=true,latest_stop_at=v_at,written_at=null,written_id=null
   where binding_id=b.id and phone=i.phone;
 end if;
end$$;

-- Retain every authenticated receipt. Exact SID/binding/phone matches support
-- receipts that arrive before the provider's response; contradictory final
-- outcomes remain visible and are not silently overwritten.
create function public.connect_service_sms_rehearsal_inbox(p_binding uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare a uuid; result jsonb;
begin
 a:=connect_service_sms_private.agency_admin(p_binding);
 select coalesce(jsonb_agg(jsonb_build_object('sid',sid,'phone',sender,'body',body,'receivedAt',received_at,'keyword',keyword)
 order by x.received_at desc),'[]'::jsonb) into result from
 (select * from connect_service_sms_private.inbound where binding_id=p_binding order by received_at desc limit 100) x;
 return jsonb_build_object('inbound',result,'outbound',(
  select coalesce(jsonb_agg(jsonb_build_object('intentId',q.id,'phone',q.phone,'attempt',q.attempt_state,'providerSid',q.provider_sid,
    'delivery',(select case when count(distinct case when z.status in('delivered','undelivered','failed','canceled') then z.status end)>1
      then 'conflict' when bool_or(z.status='delivered') then 'delivered' when bool_or(z.status='failed') then 'failed'
      when bool_or(z.status='undelivered') then 'undelivered' when bool_or(z.status='canceled') then 'canceled'
      when bool_or(z.status='sent') then 'sent' when bool_or(z.status='sending') then 'sending'
      when bool_or(z.status='queued') then 'queued' when bool_or(z.status='accepted') then 'accepted' else 'unknown' end
      from connect_service_sms_private.receipts z join connect_service_sms_private.bindings b on b.id=q.binding_id
      where z.binding_id=q.binding_id and z.sid=q.provider_sid and z.sender=b.number and z.recipient=q.phone),
    'receipts',(select coalesce(jsonb_agg(jsonb_build_object('status',z.status,'error',nullif(z.error_code,''),'at',z.received_at) order by z.received_at),'[]'::jsonb)
      from connect_service_sms_private.receipts z join connect_service_sms_private.bindings b on b.id=q.binding_id
      where z.binding_id=q.binding_id and z.sid=q.provider_sid and z.sender=b.number and z.recipient=q.phone))
    order by q.approved_at desc),'[]'::jsonb)
  from (select * from connect_service_sms_private.intents where binding_id=p_binding order by approved_at desc limit 100) q));
end$$;

revoke all on all functions in schema connect_service_sms_private from public,anon,authenticated,service_role;
revoke all on function public.connect_service_sms_rehearsal_binding(text),public.connect_service_sms_rehearsal_inbound(jsonb),
 public.connect_service_sms_rehearsal_receipt(jsonb),public.connect_service_sms_rehearsal_claim(text,uuid),
 public.connect_service_sms_rehearsal_finish(text,uuid,text,text,text),public.connect_service_sms_rehearsal_written(uuid,text,uuid,timestamptz,text),
 public.connect_service_sms_rehearsal_approve(uuid,text,uuid,text),public.connect_service_sms_rehearsal_inbox(uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_service_sms_rehearsal_binding(text),public.connect_service_sms_rehearsal_inbound(jsonb),
 public.connect_service_sms_rehearsal_receipt(jsonb),public.connect_service_sms_rehearsal_claim(text,uuid),
 public.connect_service_sms_rehearsal_finish(text,uuid,text,text,text) to service_role;
grant execute on function public.connect_service_sms_rehearsal_written(uuid,text,uuid,timestamptz,text),
 public.connect_service_sms_rehearsal_approve(uuid,text,uuid,text),public.connect_service_sms_rehearsal_inbox(uuid) to authenticated;
