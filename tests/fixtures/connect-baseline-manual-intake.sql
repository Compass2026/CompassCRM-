-- Isolated schema rehearsal; not a production migration.
-- Admin-only first slice. Portal entry will require a separate scoped contact-write contract.
-- Manual rows have no public token and cannot be converted into a web/phone source.
alter table public.inquiry_sources drop constraint inquiry_sources_kind_check;
alter table public.inquiry_sources alter column secret_name drop not null;
alter table public.inquiry_sources add constraint inquiry_sources_kind_check
  check (kind in ('website_form','phone_call','manual'));
alter table public.inquiry_sources add constraint inquiry_sources_manual_isolation
  check ((kind='manual' and secret_name is null and not enabled and site_url is null
         and token_issued_at is null and token_issued_by is null)
      or (kind in ('website_form','phone_call') and secret_name is not null));
create unique index inquiry_sources_one_manual_per_client on public.inquiry_sources(client_id) where kind='manual';

create function connect_baseline_private.guard_manual_source()
returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
  if tg_op='UPDATE' and (old.kind='manual' or new.kind='manual') and
    (new.kind,new.id,new.client_id,new.secret_name,new.source_key) is distinct from
    (old.kind,old.id,old.client_id,old.secret_name,old.source_key)
  then raise exception 'manual_source_immutable' using errcode='23514'; end if;
  return new;
end $$;
create trigger manual_source_immutable before update on public.inquiry_sources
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
  -- Only the existing agency administrator can create in a prepared tenant
  -- with enabled CRM workspace. No portal membership or access is granted.
  select t.id,t.name into v_actor,v_actor_name from public.team_members t
    where t.auth_user_id=auth.uid() and t.role='admin';
  if v_actor is null or p_client is null or not exists (
    select 1 from connect_baseline_private.baseline_settings b
    join public.crm_lite_settings s on s.client_id=b.client_id
    where b.client_id=p_client and s.enabled and s.workspace_enabled
  ) then raise exception 'manual_intake_unavailable' using errcode='42501'; end if;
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
    insert into public.inquiry_sources(client_id,source_key,kind,label,enabled,secret_name,created_by)
      values(p_client,'manual-'||p_client::text,'manual','Manual entry',false,null,v_actor)
      returning id into v_source;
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
