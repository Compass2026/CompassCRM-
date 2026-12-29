-- Require the same existing tenant lock on all canonical contact identity
-- writes for an explicitly enabled account. The legacy guard/RLS stay active.
-- Active-account writers conflicting with an in-flight import must retry, not
-- wait while holding a row lock: this prevents lock-order deadlocks.
create function connect_baseline_private.guard_contact_identity_serialization()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $contactlock$
declare v_client uuid;
begin
  if tg_op='UPDATE' and (new.client_id,new.phone_e164,lower(new.email))
      is not distinct from (old.client_id,old.phone_e164,lower(old.email))
  then return new;end if;
  v_client:=case when tg_op='INSERT' then new.client_id else old.client_id end;
  if exists(select 1 from connect_baseline_private.baseline_settings b
    where b.client_id=v_client and b.operations_enabled) then
    if current_setting('transaction_isolation')<>'read committed' then
      raise exception 'connect_contact_identity_requires_read_committed' using errcode='40001';
    end if;
    if not pg_try_advisory_xact_lock(hashtextextended('compass.crm_contact:'||v_client::text,0)) then
      raise exception 'connect_contact_identity_busy_retry' using errcode='40001';
    end if;
  end if;
  return case when tg_op='DELETE' then old else new end;
end
$contactlock$;
revoke all on function connect_baseline_private.guard_contact_identity_serialization() from public,anon,authenticated,service_role;
create trigger connect_contact_identity_serialization
  before insert or update or delete on public.contacts
  for each row execute function connect_baseline_private.guard_contact_identity_serialization();

-- Review candidate: contact import; not an active migration.
-- Canonical public.contacts only; immutable preview digest + result receipt.
-- No lead, consent, notification, provider, or portal/staff membership writes.
create table connect_baseline_private.contact_import_receipts(
  client_id uuid not null references public.clients(id) on delete cascade,
  request_id uuid not null,
  actor_id uuid not null references public.team_members(id),
  payload_sha256 text not null check(length(payload_sha256)=64),
  plan_sha256 text not null check(length(plan_sha256)=64),
  preview jsonb not null,
  previewed_at timestamptz not null default now(),
  applied_at timestamptz,
  result jsonb,
  primary key(client_id,request_id),
  check((applied_at is null)=(result is null))
);
alter table connect_baseline_private.contact_import_receipts enable row level security;
revoke all on connect_baseline_private.contact_import_receipts from public,anon,authenticated,service_role;

-- First rehearsal is agency administrator only. The canonical contacts_guard
-- permits team scope, not staff memberships. Do not grant staff broad portal or
-- team access, spoof created_by or use a service key to get around that guard.
create function connect_baseline_private.contact_import_actor(p_client uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_actor uuid;
begin
  select t.id into v_actor from public.team_members t
    join public.clients c on c.id=p_client and c.status in('active','launching')
    join public.crm_lite_settings s on s.client_id=c.id
    join connect_baseline_private.baseline_settings b on b.client_id=c.id
    where t.auth_user_id=auth.uid() and t.role='admin' and s.enabled and s.workspace_enabled
      and b.operations_enabled and b.contact_import_enabled
      and not b.outbound_enabled and not b.ai_actions_enabled and not b.billing_enabled
    for share of t,c,s,b;
  if v_actor is null then raise exception 'contact_import_unavailable' using errcode='42501'; end if;
  return v_actor;
end $$;

-- Private plan; raw identifiers are never persisted in this receipt table nor
-- exposed for existing contacts. Use the exact canonical phone and lower(email)
-- match conventions; email is not guaranteed unique, and the phone is.
create function connect_baseline_private.plan_contact_import(p_client uuid,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_input jsonb; v_index integer:=0; v_name text; v_email text; v_phone text;
  v_valid boolean; v_normalized jsonb:='[]'::jsonb; v_plan jsonb:='[]'::jsonb;
  v_row jsonb; v_match_count integer; v_match_ids uuid[]; v_match record;
  v_status text; v_reason text;
begin
  if p_rows is null or jsonb_typeof(p_rows)<>'array' then
    raise exception 'contact_import_invalid_batch' using errcode='22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 100 or octet_length(p_rows::text)>100000 then
    raise exception 'contact_import_invalid_batch' using errcode='22023';
  end if;
  for v_input in select value from jsonb_array_elements(p_rows) loop
    v_index:=v_index+1;
    v_name:=null;v_email:=null;v_phone:=null;v_valid:=false;
    if jsonb_typeof(v_input)='object' then
      if jsonb_typeof(v_input->'name')='string' then v_name:=nullif(btrim(v_input->>'name'),'');end if;
      if jsonb_typeof(v_input->'email')='string' then v_email:=nullif(lower(btrim(v_input->>'email')),'');end if;
      if jsonb_typeof(v_input->'phone')='string' then v_phone:=nullif(btrim(v_input->>'phone'),'');end if;
      v_valid:=v_name is not null and length(v_name)<=200 and v_name !~ '[[:cntrl:]]'
         and coalesce(jsonb_typeof(v_input->'email'),'null') in('null','string')
         and coalesce(jsonb_typeof(v_input->'phone'),'null') in('null','string')
         and not exists(select 1 from jsonb_object_keys(v_input) k where k not in('name','email','phone'));
      if v_email is not null and (length(v_email)>254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
        v_valid:=false;v_email:=null;
      end if;
      if v_phone is not null and v_phone !~ '^\+[1-9][0-9]{7,14}$' then
        v_valid:=false;v_phone:=null;
      end if;
      if v_email is null and v_phone is null then v_valid:=false;end if;
    end if;
    v_normalized:=v_normalized||jsonb_build_array(jsonb_build_object(
      'index',v_index,'name',v_name,'email',v_email,'phone',v_phone,'valid',coalesce(v_valid,false)));
  end loop;
  for v_row in select value from jsonb_array_elements(v_normalized) loop
    v_index:=(v_row->>'index')::integer;
    v_name:=v_row->>'name';v_email:=v_row->>'email';v_phone:=v_row->>'phone';
    v_status:='invalid';v_reason:='invalid_or_missing_identity';v_match_ids:=null;
    if (v_row->>'valid')::boolean then
      -- An overlapping incompatible/invalid row blocks every otherwise valid
      -- component that touches it, independent of input ordering. Identical
      -- normalized rows may share one canonical new contact, never merge.
      if exists(select 1 from jsonb_array_elements(v_normalized) x
        where (x->>'index')::integer<>v_index and
          ((v_email is not null and x->>'email'=v_email) or (v_phone is not null and x->>'phone'=v_phone))
          and (not (x->>'valid')::boolean
            or (x->>'name',x->>'email',x->>'phone') is distinct from (v_name,v_email,v_phone))) then
        v_status:='review_conflict';v_reason:='overlapping_batch_identity';
      else
        select count(*)::integer,array_agg(c.id order by c.id) into v_match_count,v_match_ids
          from public.contacts c where c.client_id=p_client and
          ((v_phone is not null and c.phone_e164=v_phone) or (v_email is not null and lower(c.email)=v_email));
        if v_match_count>1 then v_status:='review_conflict';v_reason:='multiple_existing_contacts';
        elsif v_match_count=1 then
          select c.id,c.phone_e164,lower(c.email) as email into v_match
            from public.contacts c where c.id=v_match_ids[1] and c.client_id=p_client;
          -- Never add another identity value to, overwrite, or merge a contact.
          if (v_phone is not null and v_match.phone_e164 is distinct from v_phone)
            or (v_email is not null and v_match.email is distinct from v_email) then
            v_status:='review_conflict';v_reason:='existing_identity_not_confirmed';
          else v_status:='duplicate';v_reason:='existing_contact';end if;
        elsif exists(select 1 from jsonb_array_elements(v_normalized) x
          where (x->>'index')::integer<v_index and (x->>'valid')::boolean
            and (x->>'name',x->>'email',x->>'phone') is not distinct from (v_name,v_email,v_phone)) then
          v_status:='duplicate';v_reason:='identical_batch_row';
        else v_status:='ready';v_reason:='new_contact';end if;
      end if;
    end if;
    v_plan:=v_plan||jsonb_build_array(jsonb_build_object(
      'index',v_index,'name',v_name,'email',v_email,'phone',v_phone,
      'status',v_status,'reason',v_reason,'match_ids',v_match_ids));
  end loop;
  return v_plan;
end $$;

create function connect_baseline_private.contact_import_summary(p_plan jsonb)
returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
  select jsonb_build_object(
    'rows',coalesce(jsonb_agg(jsonb_build_object('index',(r->>'index')::integer,'status',r->>'status','reason',r->>'reason')
      order by (r->>'index')::integer),'[]'::jsonb),
    'ready',count(*) filter(where r->>'status'='ready'),
    'duplicates',count(*) filter(where r->>'status'='duplicate'),
    'conflicts',count(*) filter(where r->>'status'='review_conflict'),
    'invalid',count(*) filter(where r->>'status'='invalid'))
  from jsonb_array_elements(p_plan) r
$$;

create function connect_baseline_private.preview_contact_import(p_client uuid,p_request uuid,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_actor uuid;v_prior connect_baseline_private.contact_import_receipts%rowtype;
  v_plan jsonb;v_summary jsonb;v_hash text;v_plan_hash text;
begin
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'contact_import_requires_read_committed' using errcode='40001';end if;
  v_actor:=connect_baseline_private.contact_import_actor(p_client);
  if p_request is null or p_rows is null or octet_length(p_rows::text)>100000
    then raise exception 'contact_import_invalid_batch' using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended('compass.crm_contact:'||p_client::text,0));
  v_hash:=encode(sha256(convert_to(p_rows::text,'UTF8')),'hex');
  select * into v_prior from connect_baseline_private.contact_import_receipts where client_id=p_client and request_id=p_request for update;
  if found then
    if v_prior.actor_id<>v_actor then raise exception 'contact_import_unavailable' using errcode='42501';end if;
    if v_prior.payload_sha256<>v_hash then raise exception 'contact_import_changed' using errcode='40001';end if;
    return v_prior.preview||jsonb_build_object('request_id',p_request,'already_applied',v_prior.applied_at is not null);
  end if;
  v_plan:=connect_baseline_private.plan_contact_import(p_client,p_rows);
  v_summary:=connect_baseline_private.contact_import_summary(v_plan);
  v_plan_hash:=encode(sha256(convert_to(v_plan::text,'UTF8')),'hex');
  insert into connect_baseline_private.contact_import_receipts(client_id,request_id,actor_id,payload_sha256,plan_sha256,preview)
    values(p_client,p_request,v_actor,v_hash,v_plan_hash,v_summary);
  return v_summary||jsonb_build_object('request_id',p_request,'already_applied',false);
end $$;

create function connect_baseline_private.apply_contact_import(p_client uuid,p_request uuid,p_rows jsonb,p_confirm boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_actor uuid;v_prior connect_baseline_private.contact_import_receipts%rowtype;
  v_plan jsonb;v_row jsonb;v_hash text;v_plan_hash text;v_id uuid;
  v_created jsonb:='[]'::jsonb;v_result jsonb;
begin
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'contact_import_requires_read_committed' using errcode='40001';end if;
  v_actor:=connect_baseline_private.contact_import_actor(p_client);
  if p_confirm is distinct from true then raise exception 'contact_import_confirmation_required' using errcode='22023';end if;
  if p_request is null or p_rows is null or octet_length(p_rows::text)>100000
    then raise exception 'contact_import_invalid_batch' using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended('compass.crm_contact:'||p_client::text,0));
  select * into v_prior from connect_baseline_private.contact_import_receipts where client_id=p_client and request_id=p_request for update;
  if not found or v_prior.actor_id<>v_actor then raise exception 'contact_import_unavailable' using errcode='42501';end if;
  v_hash:=encode(sha256(convert_to(p_rows::text,'UTF8')),'hex');
  if v_prior.payload_sha256<>v_hash then raise exception 'contact_import_changed' using errcode='40001';end if;
  if v_prior.applied_at is not null then return v_prior.result||jsonb_build_object('duplicate',true);end if;
  -- All active-tenant canonical identity writers now share the advisory key
  -- (including direct team, service/web contact creation and inbound SMS).
  -- No table-wide lock during routine import. Re-read only under that key.
  v_plan:=connect_baseline_private.plan_contact_import(p_client,p_rows);
  v_plan_hash:=encode(sha256(convert_to(v_plan::text,'UTF8')),'hex');
  if v_plan_hash<>v_prior.plan_sha256 then raise exception 'contact_import_preview_stale' using errcode='40001';end if;
  for v_row in select value from jsonb_array_elements(v_plan) loop
    if v_row->>'status'='ready' then
      insert into public.contacts(client_id,first_name,email,phone_e164,source,created_by)
        values(p_client,v_row->>'name',v_row->>'email',v_row->>'phone','import',v_actor)
        returning id into v_id;
      v_created:=v_created||jsonb_build_array(jsonb_build_object('index',(v_row->>'index')::integer,'contact_id',v_id));
    end if;
  end loop;
  v_result:=v_prior.preview||jsonb_build_object('request_id',p_request,'created',jsonb_array_length(v_created),
    'created_contacts',v_created,'duplicate',false,'consent_created',false,'leads_created',false);
  update connect_baseline_private.contact_import_receipts
    set applied_at=now(),result=v_result where client_id=p_client and request_id=p_request;
  return v_result;
end $$;

revoke all on function connect_baseline_private.contact_import_actor(uuid) from public,anon,authenticated,service_role;
revoke all on function connect_baseline_private.plan_contact_import(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function connect_baseline_private.contact_import_summary(jsonb) from public,anon,authenticated,service_role;
revoke all on function connect_baseline_private.preview_contact_import(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function connect_baseline_private.apply_contact_import(uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function connect_baseline_private.preview_contact_import(uuid,uuid,jsonb) to authenticated;
grant execute on function connect_baseline_private.apply_contact_import(uuid,uuid,jsonb,boolean) to authenticated;
create function public.connect_product_contact_import_preview(p_client uuid,p_request uuid,p_rows jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.preview_contact_import(p_client,p_request,p_rows)$$;
create function public.connect_product_contact_import_apply(p_client uuid,p_request uuid,p_rows jsonb,p_confirm boolean)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.apply_contact_import(p_client,p_request,p_rows,p_confirm)$$;
revoke all on function public.connect_product_contact_import_preview(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.connect_product_contact_import_apply(uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function public.connect_product_contact_import_preview(uuid,uuid,jsonb) to authenticated;
grant execute on function public.connect_product_contact_import_apply(uuid,uuid,jsonb,boolean) to authenticated;
