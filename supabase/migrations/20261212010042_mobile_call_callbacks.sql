-- Mobile bridge callbacks are opt-in and keep the original customer number.
alter table client_voice_settings add column mobile_callback_enabled boolean not null default false;
alter table client_voice_calls
  add column callback_request_id uuid unique,
  add column callback_source_id uuid,
  add column callback_mobile_number text,
  add column callback_account_sid text,
  add column callback_child_sid text,
  add column callback_phase text check (callback_phase in ('starting','waiting','dialing','connected','finished','uncertain')),
  add column callback_mobile_status text,
  add constraint callback_source_client_fk foreign key(callback_source_id,client_id) references client_voice_calls(id,client_id);
create index client_voice_callback_active on client_voice_calls(client_id,callback_phase) where callback_request_id is not null;

create function client_voice_reserve_callback(p_client uuid,p_actor uuid,p_inquiry uuid,p_source uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_source client_voice_calls;
  v_call client_voice_calls;
  v_mobile text;
  v_business text;
  v_destination text;
  v_account text;
  v_team boolean;
begin
  if crm_caller()<>'service' then raise exception 'forbidden' using errcode='42501'; end if;
  if p_request is null or p_actor is null or p_client is null or p_inquiry is null or p_source is null then raise exception 'invalid_request'; end if;
  select exists(select 1 from team_members where auth_user_id=p_actor) into v_team;
  if not exists(select 1 from clients c join crm_lite_settings s on s.client_id=c.id
    where c.id=p_client and c.status not in ('paused','offboarded') and s.enabled
    and (v_team or (s.portal_enabled and exists(select 1 from portal_users where client_id=c.id and auth_user_id=p_actor and is_active))))
  then raise exception 'forbidden' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('compass.mobile.callback:'||p_client::text,0));
  select * into v_call from client_voice_calls where callback_request_id=p_request;
  if found then
    if v_call.client_id<>p_client or v_call.actor_id<>p_actor or v_call.inquiry_id<>p_inquiry or v_call.callback_source_id<>p_source then
      raise exception 'invalid_request' using errcode='42501';
    end if;
    return jsonb_build_object('created',false,'call',to_jsonb(v_call));
  end if;
  select * into v_source from client_voice_calls where id=p_source and client_id=p_client and inquiry_id=p_inquiry;
  if not found then raise exception 'call_not_found'; end if;
  v_business:=case when v_source.direction='inbound' then v_source.to_number else v_source.from_number end;
  v_destination:=case when v_source.direction='inbound' then v_source.from_number else v_source.to_number end;
  select s.forward_number,a.provider_account_sid into v_mobile,v_account
    from client_voice_settings s join communication_numbers n on n.client_id=s.client_id
    join communication_accounts a on a.id=n.communication_account_id and a.client_id=s.client_id
    where s.client_id=p_client and s.enabled and s.mobile_callback_enabled
      and n.phone_number_e164=v_business and n.status='active' and n.voice_enabled
      and a.provider='twilio' and a.status='active';
  if v_mobile is null or v_account is null then raise exception 'mobile_callback_not_ready'; end if;
  if v_destination !~ '^\+[1-9][0-9]{7,14}$' or v_destination in (v_mobile,v_business) or v_mobile=v_business then
    raise exception 'no_callback_number';
  end if;
  if exists(select 1 from client_voice_calls where client_id=p_client and callback_phase is not null and callback_phase<>'finished') then
    raise exception 'callback_in_progress';
  end if;
  if (select count(*) from client_voice_calls where client_id=p_client and callback_request_id is not null and created_at>now()-interval '1 minute')>=3 then
    raise exception 'rate_limited';
  end if;
  insert into client_voice_calls(client_id,inquiry_id,actor_id,direction,from_number,to_number,status,expires_at,
    callback_request_id,callback_source_id,callback_mobile_number,callback_account_sid,callback_phase)
  values(p_client,p_inquiry,p_actor,'outbound',v_business,v_destination,'calling-mobile',now()+interval '2 minutes',
    p_request,p_source,v_mobile,v_account,'starting') returning * into v_call;
  return jsonb_build_object('created',true,'call',to_jsonb(v_call));
end $$;
revoke all on function client_voice_reserve_callback(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function client_voice_reserve_callback(uuid,uuid,uuid,uuid,uuid) to service_role;
