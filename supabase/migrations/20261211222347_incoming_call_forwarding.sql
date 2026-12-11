-- Opt-in forwarding. Original caller numbers are recorded before forwarding.
-- No client's routing or recording settings are changed by this migration.
alter table inquiry_sources drop constraint inquiry_sources_kind_check;
alter table inquiry_sources add constraint inquiry_sources_kind_check check (kind in ('website_form','phone_call'));
alter table client_voice_settings
  add column forward_number text check (forward_number ~ '^\+[1-9][0-9]{7,14}$'),
  add column forward_screen_url text check (forward_screen_url ~ '^https://handler\.twilio\.com/twiml/EH[0-9a-fA-F]{32}$'),
  add column forward_business_id boolean not null default false,
  add column forward_source_id uuid,
  add constraint voice_forward_source_client_fk foreign key (forward_source_id,client_id) references inquiry_sources(id,client_id);

create function client_voice_record_incoming(p_account text,p_sid text,p_from text,p_to text)
returns jsonb language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare
  v_client uuid;
  v_source uuid;
  v_inquiry uuid;
  v_contact uuid;
  v_phone text;
  v_call client_voice_calls;
  v_old_write text := coalesce(current_setting('compass.crm_write',true),'');
begin
  if crm_caller() <> 'service' then raise exception 'forbidden' using errcode='42501'; end if;
  if p_sid is null or p_sid !~ '^CA[0-9a-fA-F]{32}$' or p_from is null or length(p_from) not between 1 and 60 then
    raise exception 'invalid call' using errcode='22023';
  end if;
  select a.client_id,s.forward_source_id into v_client,v_source
    from communication_accounts a
    join communication_numbers n on n.communication_account_id=a.id and n.client_id=a.client_id
    join client_voice_settings s on s.client_id=a.client_id
    join crm_lite_settings crm on crm.client_id=a.client_id
    join clients c on c.id=a.client_id
    join inquiry_sources src on src.id=s.forward_source_id and src.client_id=a.client_id
    where a.provider_account_sid=p_account and a.provider='twilio' and a.status='active'
      and n.phone_number_e164=p_to and n.status='active' and n.voice_enabled
      and s.enabled and s.forward_number is not null and s.forward_number<>p_to
      and crm.enabled and c.status not in ('paused','offboarded')
      and src.kind='phone_call' and src.enabled;
  if v_client is null then raise exception 'forwarding not configured' using errcode='42501'; end if;
  -- Serialize one caller's lead resolution, then the provider event. Retries
  -- cannot create duplicate inquiries or replace an existing call's identity.
  perform pg_advisory_xact_lock(hashtextextended('compass.incoming:'||v_client::text||':'||p_from,0));
  perform pg_advisory_xact_lock(hashtextextended('compass.incoming.sid:'||p_sid,0));
  select * into v_call from client_voice_calls where provider_sid=p_sid;
  if found then
    if v_call.client_id<>v_client or v_call.direction<>'inbound' or v_call.from_number<>p_from or v_call.to_number<>p_to then
      raise exception 'call identity mismatch' using errcode='42501';
    end if;
    return to_jsonb(v_call);
  end if;
  v_phone := case when p_from ~ '^\+[1-9][0-9]{7,14}$' then p_from end;
  if v_phone is not null then
    select id into v_inquiry from inquiries where client_id=v_client and phone_e164=v_phone
      order by received_at desc,id limit 1;
    select id into v_contact from contacts where client_id=v_client and phone_e164=v_phone;
  end if;
  if v_inquiry is null then
    perform set_config('compass.crm_write','on',true);
    insert into inquiries(client_id,source_id,submission_id,contact_id,name,phone,phone_e164,message,submitted_at,payload_sha256)
    values(v_client,v_source,p_sid,v_contact,
      case when v_phone is null then 'Phone caller (number withheld)' else 'Phone caller '||v_phone end,
      p_from,v_phone,'Incoming call to the business line. Open Calls with this lead for the call outcome. No text-message permission was collected.',
      now(),encode(digest(p_account||':'||p_sid||':'||p_from||':'||p_to,'sha256'),'hex')) returning id into v_inquiry;
    insert into inquiry_events(client_id,inquiry_id,kind,to_status,detail,actor_kind,actor_name)
      values(v_client,v_inquiry,'received','new',jsonb_build_object('source','Incoming phone call','provider_sid',p_sid),'system','Business phone');
    perform set_config('compass.crm_write',v_old_write,true);
  end if;
  insert into client_voice_calls(client_id,inquiry_id,provider_sid,direction,from_number,to_number,status)
    values(v_client,v_inquiry,p_sid,'inbound',p_from,p_to,'ringing') returning * into v_call;
  return to_jsonb(v_call);
end $$;
revoke all on function client_voice_record_incoming(text,text,text,text) from public,anon,authenticated;
grant execute on function client_voice_record_incoming(text,text,text,text) to service_role;
comment on function client_voice_record_incoming(text,text,text,text) is
  'Signed incoming-call webhook only. Maps the account and owned destination to a client, preserves caller ID, resolves a visible inquiry, and deduplicates the call. Does not grant SMS consent or send notifications.';
