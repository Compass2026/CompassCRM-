-- Assert original source bodies immediately before any replacement.
do $check$ begin
  if (select md5(prosrc) from pg_proc where oid='public.crm_ingest_inquiry(jsonb)'::regprocedure) is distinct from 'cada04c4ca0097e44d39fd65170243a4' then raise exception 'connect intake drift: crm_ingest_inquiry'; end if;
  if (select md5(prosrc) from pg_proc where oid='public.crm_inquiry_source(text)'::regprocedure) is distinct from 'd20211fd6302840b04431c68aed28247' then raise exception 'connect intake drift: crm_inquiry_source'; end if;
  if (select md5(prosrc) from pg_proc where oid='public.crm_record_token_issued(uuid,uuid)'::regprocedure) is distinct from '04a32a283a129c1f5301428ccf82e4eb' then raise exception 'connect intake drift: crm_record_token_issued'; end if;
end $check$;
-- Review candidate, tokenless admin-only intake; not an active migration.
-- Manual rows have no public token and cannot be converted into a web/phone source.
alter table public.inquiry_sources drop constraint inquiry_sources_kind_check;
alter table public.inquiry_sources alter column secret_name drop not null;
alter table public.inquiry_sources add constraint inquiry_sources_kind_check
  check (kind in ('website_form','phone_call','manual'));
alter table public.inquiry_sources add constraint inquiry_sources_manual_isolation
  check ((kind='manual' and secret_name is null and not enabled and site_url is null
         and token_issued_at is null and token_issued_by is null
         and label='Manual entry' and source_key='manual-'||client_id::text)
      or (kind in ('website_form','phone_call') and secret_name is not null));
create unique index inquiry_sources_one_manual_per_client on public.inquiry_sources(client_id) where kind='manual';

create function connect_baseline_private.guard_manual_source()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='INSERT' and new.kind='manual' then
    if current_setting('compass.manual_source_write',true) is distinct from 'on' or not exists(
      select 1 from public.team_members t join connect_baseline_private.baseline_settings b on b.client_id=new.client_id
      where t.auth_user_id=auth.uid() and t.role='admin' and b.operations_enabled
    ) then raise exception 'manual_source_unavailable' using errcode='42501'; end if;
  end if;
  if tg_op='UPDATE' and (old.kind='manual' or new.kind='manual') and
    (new.kind,new.id,new.client_id,new.secret_name,new.source_key) is distinct from
    (old.kind,old.id,old.client_id,old.secret_name,old.source_key)
  then raise exception 'manual_source_immutable' using errcode='23514'; end if;
  return new;
end $$;
create trigger manual_source_immutable before insert or update on public.inquiry_sources
for each row execute function connect_baseline_private.guard_manual_source();
revoke all on function connect_baseline_private.guard_manual_source() from public,anon,authenticated,service_role;

create function connect_baseline_private.create_manual_lead(
  p_client uuid,p_request uuid,p_name text,p_email text,p_phone text,p_service text,p_message text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_actor uuid; v_actor_name text;
  v_name text := nullif(btrim(p_name),'');
  v_email text := nullif(lower(btrim(p_email)),'');
  v_phone text := nullif(btrim(p_phone),'');
  v_service text := nullif(btrim(p_service),'');
  v_message text := nullif(btrim(p_message),'');
  v_source uuid; v_existing record; v_contact uuid; v_by_phone uuid;
  v_email_count integer; v_by_email uuid; v_match text; v_inquiry uuid; v_hash text;
begin
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'manual_intake_requires_read_committed' using errcode='40001';end if;
  -- Only the existing agency administrator can create in a prepared tenant
  -- with enabled CRM workspace. No portal membership or access is granted.
  select t.id,t.name into v_actor,v_actor_name from public.team_members t
    join public.clients c on c.id=p_client and c.status in('active','launching')
    join connect_baseline_private.baseline_settings b on b.client_id=c.id and b.operations_enabled
    join public.crm_lite_settings s on s.client_id=c.id and s.enabled and s.workspace_enabled
    where t.auth_user_id=auth.uid() and t.role='admin'
    for share of t,c,b,s;
  if v_actor is null then raise exception 'manual_intake_unavailable' using errcode='42501'; end if;
  if p_request is null or v_name is null or length(v_name)>200 or v_message is null
    or length(v_message)>10000 or length(v_service)>200
    or (v_email is null and v_phone is null)
    or (v_email is not null and (length(v_email)>254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
    or (v_phone is not null and v_phone !~ '^\+[1-9][0-9]{7,14}$')
    then raise exception 'invalid_manual_lead' using errcode='22023'; end if;
  -- Same tenant-wide contact lock as existing web intake.
  perform pg_advisory_xact_lock(hashtextextended('compass.crm_contact:'||p_client::text,0));
  select id into v_source from public.inquiry_sources where client_id=p_client and kind='manual';
  if not found then
    perform set_config('compass.manual_source_write','on',true);
    insert into public.inquiry_sources(client_id,source_key,kind,label,enabled,secret_name,created_by)
      values(p_client,'manual-'||p_client::text,'manual','Manual entry',false,null,v_actor)
      returning id into v_source;
    perform set_config('compass.manual_source_write','',true);
  end if;
  v_hash := encode(sha256(convert_to(jsonb_build_array(v_name,v_email,v_phone,v_service,v_message)::text,'UTF8')),'hex');
  select id,contact_id,payload_sha256 into v_existing from public.inquiries
    where client_id=p_client and source_id=v_source and submission_id=p_request::text;
  if found then
    if v_existing.payload_sha256 is distinct from v_hash
      then raise exception 'manual_request_conflict' using errcode='40001'; end if;
    return jsonb_build_object('inquiry_id',v_existing.id,'contact_id',v_existing.contact_id,'duplicate',true);
  end if;
  if v_phone is not null then
    select id into v_by_phone from public.contacts where client_id=p_client and phone_e164=v_phone;
  end if;
  if v_email is not null then
    select count(*) into v_email_count from public.contacts where client_id=p_client and lower(email)=v_email;
    if v_email_count>1 then raise exception 'manual_contact_ambiguous' using errcode='22023'; end if;
    select id into v_by_email from public.contacts where client_id=p_client and lower(email)=v_email;
  end if;
  if v_by_phone is not null and v_by_email is not null and v_by_phone<>v_by_email
    then raise exception 'manual_contact_ambiguous' using errcode='22023'; end if;
  -- Never overwrite or silently merge existing contact details.
  if v_phone is not null and v_by_email is not null and v_by_phone is null and exists(
    select 1 from public.contacts c where c.id=v_by_email and c.client_id=p_client and c.phone_e164 is not null
  ) then raise exception 'manual_contact_ambiguous' using errcode='22023'; end if;
  v_contact := coalesce(v_by_phone,v_by_email);
  if v_contact is null then
    insert into public.contacts(client_id,first_name,email,phone_e164,source,created_by)
      values(p_client,v_name,v_email,v_phone,'manual',v_actor) returning id into v_contact;
    v_match := 'created';
  else v_match := case when v_by_phone is not null then 'phone' else 'email' end;
  end if;
  -- Original CRM guard is kept; invocation is scoped and doesn't grant direct table access.
  perform set_config('compass.crm_write','on',true);
  insert into public.inquiries(client_id,source_id,submission_id,contact_id,name,email,phone,phone_e164,
    service_type,message,submitted_at,payload_sha256)
    values(p_client,v_source,p_request::text,v_contact,v_name,v_email,v_phone,v_phone,
      v_service,v_message,now(),v_hash)
    returning id into v_inquiry;
  insert into public.inquiry_events(client_id,inquiry_id,kind,to_status,detail,actor_kind,actor_team_member_id,actor_name)
    values(p_client,v_inquiry,'received','new',jsonb_build_object('source','Manual entry','channel','manual'),
      'team',v_actor,v_actor_name);
  insert into public.inquiry_events(client_id,inquiry_id,kind,detail,actor_kind,actor_team_member_id,actor_name)
    values(p_client,v_inquiry,'contact_matched',jsonb_build_object('matched_by',v_match),
      'team',v_actor,v_actor_name);
  perform set_config('compass.crm_write','',true);
  -- No alert jobs, consent, email outcomes, calls, or external provider effects.
  return jsonb_build_object('inquiry_id',v_inquiry,'contact_id',v_contact,'duplicate',false);
end $$;
revoke all on function connect_baseline_private.create_manual_lead(uuid,uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function connect_baseline_private.create_manual_lead(uuid,uuid,text,text,text,text,text) to authenticated;
create function public.connect_baseline_manual_lead(p_client uuid,p_request uuid,p_name text,p_email text,p_phone text,p_service text,p_message text)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp
as $$select connect_baseline_private.create_manual_lead(p_client,p_request,p_name,p_email,p_phone,p_service,p_message)$$;
revoke all on function public.connect_baseline_manual_lead(uuid,uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.connect_baseline_manual_lead(uuid,uuid,text,text,text,text,text) to authenticated;

-- Exact static CREATE OR REPLACE; original legacy service roles retained.
CREATE OR REPLACE FUNCTION public.crm_ingest_inquiry(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_source uuid := nullif(p->>'source_id', '')::uuid;
  v_sub text := btrim(coalesce(p->>'submission_id', ''));
  v_name text := btrim(coalesce(p->>'name', ''));
  v_email text := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
  v_phone text := nullif(btrim(coalesce(p->>'phone', '')), '');
  v_message text := coalesce(p->>'message', '');
  v_hash text := lower(coalesce(p->>'payload_sha256', ''));
  v_email_status text := coalesce(nullif(p->>'email_status', ''), 'not_reported');
  v_email_id text := nullif(btrim(coalesce(p->>'email_provider_id', '')), '');
  v_submitted timestamptz;
  v_src record;
  v_st record;
  v_dup record;
  v_phone_e164 text;
  v_match jsonb;
  v_contact uuid;
  v_contact_created boolean := false;
  v_inquiry uuid;
  v_consent jsonb;
  r record;
  v_reason text;
  v_jobs jsonb := '[]'::jsonb;
  v_job uuid;
  v_rank_new int;
  v_rank_old int;
begin
  if crm_caller() <> 'service' then
    raise exception 'forbidden: inquiries are recorded by the inquiry-intake function only' using errcode = 'insufficient_privilege';
  end if;
  if v_source is null then raise exception 'invalid: source_id' using errcode = '22023'; end if;
  if v_sub !~ '^[A-Za-z0-9._:-]{8,100}$' then raise exception 'invalid: submission_id' using errcode = '22023'; end if;
  if v_email_status not in ('not_reported', 'failed', 'accepted') then raise exception 'invalid: email_status' using errcode = '22023'; end if;
  if v_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid: payload_sha256' using errcode = '22023'; end if;
  if p ? 'sms_consent' and jsonb_typeof(p->'sms_consent') not in ('object', 'null') then
    raise exception 'invalid: sms_consent' using errcode = '22023';
  end if;

  select s.id, s.client_id, s.enabled, s.label into v_src from inquiry_sources s where s.id = v_source and s.kind <> 'manual';
  if not found then raise exception 'not_found: no such inquiry source' using errcode = 'P0002'; end if;

  perform pg_advisory_xact_lock(hashtextextended('compass.inquiry:' || v_source::text || ':' || v_sub, 0));
  perform set_config('compass.crm_write', 'on', true);

  -- A retry of a submission already recorded: the first record stands; only
  -- the website's email outcome may move forward (failed → accepted). No
  -- contact or consent work, so a retry never adds a consent event.
  select id, client_id, email_status, payload_sha256 into v_dup from inquiries where source_id = v_source and submission_id = v_sub
    for update;
  if found then
    v_rank_new := case v_email_status when 'accepted' then 2 when 'failed' then 1 else 0 end;
    v_rank_old := case v_dup.email_status when 'accepted' then 2 when 'failed' then 1 else 0 end;
    if v_rank_new > v_rank_old then
      update inquiries set email_status = v_email_status, email_provider_id = coalesce(v_email_id, email_provider_id),
        email_reported_at = now() where id = v_dup.id;
      insert into inquiry_events (client_id, inquiry_id, kind, detail, actor_kind, actor_name)
      values (v_dup.client_id, v_dup.id, 'email_reported', jsonb_build_object('email_status', v_email_status, 'retry', true),
        'website', v_src.label);
    end if;
    perform set_config('compass.crm_write', '', true);
    return jsonb_build_object('duplicate', true, 'inquiry_id', v_dup.id, 'payload_matches', v_dup.payload_sha256 = v_hash);
  end if;

  -- A new submission: the source and the client must be on.
  if not v_src.enabled then raise exception 'not_enabled: this inquiry source is disabled' using errcode = 'P0001'; end if;
  select * into v_st from crm_lite_settings where client_id = v_src.client_id;
  if not found or not v_st.enabled then
    raise exception 'not_enabled: CRM Lite is not enabled for this client' using errcode = 'P0001';
  end if;

  if length(v_name) = 0 or length(v_name) > 200 then raise exception 'invalid: name' using errcode = '22023'; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid: email' using errcode = '22023';
  end if;
  if length(btrim(v_message)) = 0 or length(v_message) > 10000 then raise exception 'invalid: message' using errcode = '22023'; end if;
  if v_email is null and v_phone is null then raise exception 'invalid: an inquiry needs an email or a phone' using errcode = '22023'; end if;
  begin
    v_submitted := coalesce(nullif(p->>'submitted_at', '')::timestamptz, now());
  exception when others then
    raise exception 'invalid: submitted_at' using errcode = '22023';
  end;
  -- A clock far off is recorded as received now, never in the future.
  if v_submitted > now() + interval '5 minutes' or v_submitted < now() - interval '7 days' then v_submitted := now(); end if;
  v_phone_e164 := crm_phone_e164(v_phone);

  -- The contact, within this client only. The inquiry's phone decides.
  v_match := crm_resolve_inquiry_contact(v_src.client_id, v_name, v_email, v_phone_e164);
  v_contact := (v_match->>'contact_id')::uuid;
  v_contact_created := (v_match->>'created')::boolean;

  insert into inquiries (client_id, source_id, submission_id, contact_id, name, email, phone, phone_e164, location, service_type,
    budget, message, page_url, submitted_at, payload_sha256, email_status, email_provider_id, email_reported_at)
  values (v_src.client_id, v_source, v_sub, v_contact, v_name, v_email, left(v_phone, 60), v_phone_e164,
    nullif(left(btrim(coalesce(p->>'location', '')), 200), ''), nullif(left(btrim(coalesce(p->>'service_type', '')), 200), ''),
    nullif(left(btrim(coalesce(p->>'budget', '')), 200), ''), v_message,
    case when coalesce(p->>'page_url', '') ~ '^https://' then left(p->>'page_url', 2000) end,
    v_submitted, v_hash, v_email_status, v_email_id, case when v_email_status <> 'not_reported' then now() end)
  returning id into v_inquiry;
  insert into inquiry_events (client_id, inquiry_id, kind, to_status, detail, actor_kind, actor_name)
  values (v_src.client_id, v_inquiry, 'received', 'new',
    jsonb_build_object('source', v_src.label, 'email_status', v_email_status), 'website', v_src.label);
  insert into inquiry_events (client_id, inquiry_id, kind, detail, actor_kind, actor_name)
  values (v_src.client_id, v_inquiry, 'contact_matched', v_match, 'system', 'inquiry intake');

  v_consent := crm_apply_web_consent(v_src.client_id, v_contact, v_inquiry, v_phone_e164, p->'sms_consent', v_src.label, v_sub);
  if v_consent is not null then
    insert into inquiry_events (client_id, inquiry_id, kind, detail, actor_kind, actor_name)
    values (v_src.client_id, v_inquiry, 'sms_consent',
      v_consent || jsonb_build_object('disclosure_version', nullif(p->'sms_consent'->>'disclosure_version', '')),
      'website', v_src.label);
  end if;

  -- One alert job per recipient. A closed gate blocks the job for good, so
  -- turning alerts on later never texts about this inquiry.
  for r in select id, phone_e164 from notification_recipients where client_id = v_src.client_id and channel = 'sms' order by created_at loop
    v_reason := crm_notification_block_reason(r.id, v_st.sms_sender_id, false);
    insert into notification_jobs (client_id, kind, inquiry_id, recipient_id, sender_id, status, block_reason, to_e164, from_e164,
      body, next_attempt_at)
    values (v_src.client_id, 'inquiry_alert', v_inquiry, r.id, v_st.sms_sender_id,
      case when v_reason is null then 'queued' else 'blocked' end, v_reason, r.phone_e164,
      (select phone_e164 from notification_senders where id = v_st.sms_sender_id),
      coalesce(crm_inquiry_alert_text(v_inquiry, r.id, v_st.sms_sender_id),
        'Compass Marketing: you have a new website inquiry. Reply STOP to opt out or HELP for help.'),
      case when v_reason is null then now() end)
    returning id into v_job;
    v_jobs := v_jobs || jsonb_build_object('job_id', v_job, 'status', case when v_reason is null then 'queued' else 'blocked' end,
      'block_reason', v_reason);
  end loop;
  perform set_config('compass.crm_write', '', true);

  return jsonb_build_object('duplicate', false, 'inquiry_id', v_inquiry, 'client_id', v_src.client_id, 'contact_id', v_contact,
    'contact_created', v_contact_created, 'contact_matched_by', v_match->>'matched_by',
    'sms_consent', coalesce(v_consent->>'outcome', 'not_sent'), 'jobs', v_jobs);
end $function$;

CREATE OR REPLACE FUNCTION public.crm_inquiry_source(p_key text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case when crm_caller() = 'service' then (
    select jsonb_build_object('id', s.id, 'client_id', s.client_id, 'enabled', s.enabled, 'secret_name', s.secret_name,
      'client_enabled', coalesce(st.enabled, false))
    from inquiry_sources s left join crm_lite_settings st on st.client_id = s.client_id
    where s.source_key = p_key and s.kind <> 'manual') end
$function$;

CREATE OR REPLACE FUNCTION public.crm_record_token_issued(p_source uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_name text;
begin
  if crm_caller() <> 'service' then
    raise exception 'forbidden: tokens are issued by the crm-lite function only' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from team_members where id = p_actor and role = 'admin') then
    raise exception 'forbidden: only an admin issues an intake token' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('compass.crm_write', 'on', true);
  update inquiry_sources set token_issued_at = now(), token_issued_by = p_actor where id = p_source and kind <> 'manual'
    returning secret_name into v_name;
  perform set_config('compass.crm_write', '', true);
  if v_name is null then raise exception 'not_found: no such inquiry source' using errcode = 'P0002'; end if;
  return jsonb_build_object('source_id', p_source, 'secret_name', v_name);
end $function$;

revoke all on function public.crm_ingest_inquiry(jsonb),public.crm_inquiry_source(text),public.crm_record_token_issued(uuid,uuid) from public,anon,authenticated;
grant execute on function public.crm_ingest_inquiry(jsonb),public.crm_inquiry_source(text),public.crm_record_token_issued(uuid,uuid) to service_role;

-- Preserve exact existing legacy sale behavior and roles, but both outcome
-- bounds follow the validated tenant business zone when explicitly prepared.
-- No baseline configuration exists for untouched legacy pilot tenants, which
-- therefore retain the original hardcoded Central fallback.
do $check$ begin
  if (select md5(prosrc) from pg_proc where oid='public.crm_connect_sale(uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean)'::regprocedure) is distinct from '40400bafb848905290f4e7fde45f4363'
    then raise exception 'connect production legacy sale drift';end if;
end $check$;
CREATE OR REPLACE FUNCTION public.crm_connect_sale(p_inquiry uuid, p_revision integer, p_status text, p_changed timestamp with time zone, p_stage text, p_estimate bigint, p_agreed bigint, p_reason text, p_outcome date, p_distinct boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    or p_outcome < (lead.received_at at time zone coalesce((select b.time_zone from connect_baseline_private.baseline_settings b where b.client_id=lead.client_id),'America/Chicago'))::date
    or p_outcome > (now() at time zone coalesce((select b.time_zone from connect_baseline_private.baseline_settings b where b.client_id=lead.client_id),'America/Chicago'))::date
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
end $function$;
revoke all on function public.crm_connect_sale(uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) from public,anon;
grant execute on function public.crm_connect_sale(uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) to authenticated,service_role;
