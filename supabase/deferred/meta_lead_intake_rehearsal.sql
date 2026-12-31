-- Review-only; not part of active migrations. No source/binding is enabled.
-- Exact source account and form jointly bind the provider lead to one client.
create schema meta_intake_private;
revoke all on schema meta_intake_private from public,anon,authenticated,service_role;
alter table public.inquiry_sources drop constraint inquiry_sources_kind_check;
alter table public.inquiry_sources add constraint inquiry_sources_kind_check check(kind in ('website_form','phone_call','meta_lead_form'));
create table meta_intake_private.bindings(
 account_id text not null check(account_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 form_id text not null check(form_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 client_id uuid not null references public.clients(id),
 source_id uuid not null,
 enabled boolean not null default false,
 primary key(account_id,form_id), unique(source_id),
 unique(account_id,form_id,client_id,source_id),
 foreign key(source_id,client_id) references public.inquiry_sources(id,client_id)
);
create table meta_intake_private.receipts(
 account_id text not null, form_id text not null, leadgen_id text not null,
 client_id uuid not null, source_id uuid not null, inquiry_id uuid not null,
 fingerprint text not null,
 primary key(account_id,leadgen_id),
 foreign key(account_id,form_id,client_id,source_id) references meta_intake_private.bindings(account_id,form_id,client_id,source_id),
 foreign key(inquiry_id,client_id) references public.inquiries(id,client_id)
);
create table meta_intake_private.deliveries(
 event_id text primary key, account_id text not null, leadgen_id text not null,
 foreign key(account_id,leadgen_id) references meta_intake_private.receipts(account_id,leadgen_id)
);
alter table meta_intake_private.bindings enable row level security;
alter table meta_intake_private.receipts enable row level security;
alter table meta_intake_private.deliveries enable row level security;
revoke all on all tables in schema meta_intake_private from public,anon,authenticated,service_role;

create function public.meta_intake_record(p jsonb) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
 b record; existing record; d record; i uuid; fingerprint text;
 account text:=p->>'accountId'; form text:=p->>'formId'; lead text:=p->>'leadgenId'; event text:=p->>'deliveryId';
 submitted timestamptz; name text:=p->>'name'; email text:=nullif(lower(btrim(p->>'email')),''); phone text:=nullif(btrim(p->>'phone'),'');
begin
 if public.crm_caller()<>'service' then raise exception 'forbidden' using errcode='42501'; end if;
 if account is null or form is null or lead is null or event is null
 or account !~ '^[A-Za-z0-9_-]{1,128}$' or form !~ '^[A-Za-z0-9_-]{1,128}$'
 or lead !~ '^[A-Za-z0-9_-]{1,128}$' or event !~ '^[A-Za-z0-9_-]{1,128}$' then raise exception 'invalid_identity' using errcode='22023'; end if;
 if name is null or length(btrim(name)) not between 1 and 200 or (email is null and phone is null)
 or (email is not null and (length(email)>254 or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
 or length(phone)>60 then raise exception 'invalid_contact' using errcode='22023'; end if;
 submitted:=(p->>'submittedAt')::timestamptz;
 if submitted is null or submitted>now()+interval '5 minutes' then raise exception 'invalid_time' using errcode='22023'; end if;
 if p->'publisherPlatform' is distinct from 'null'::jsonb and coalesce(p->>'publisherPlatform','') not in ('facebook','instagram') then raise exception 'invalid_platform' using errcode='22023'; end if;
 if jsonb_typeof(p->'organic') is distinct from 'boolean' then raise exception 'invalid_provenance' using errcode='22023'; end if;
 if jsonb_typeof(p) is distinct from 'object' or
  exists(select 1 from jsonb_object_keys(p) k where k not in ('deliveryId','accountId','formId','leadgenId','clientId','submittedAt','publisherPlatform','campaignId','adId','adsetId','organic','name','email','phone')) then
   raise exception 'invalid_payload_fields' using errcode='22023';
 end if;
 if exists(select 1 from unnest(array['campaignId','adId','adsetId']) as k where p->k is distinct from 'null'::jsonb and (jsonb_typeof(p->k) is distinct from 'string' or p->>k !~ '^[A-Za-z0-9_-]{1,128}$')) then
  raise exception 'invalid_attribution' using errcode='22023';
 end if;
 select x.* into b from meta_intake_private.bindings x
 join public.inquiry_sources s on s.id=x.source_id and s.client_id=x.client_id and s.kind='meta_lead_form'
 join public.crm_lite_settings c on c.client_id=x.client_id
 where x.account_id=account and x.form_id=form and x.enabled and s.enabled and c.enabled and not c.portal_enabled
 for update of x,s,c;
 if not found or b.client_id::text is distinct from p->>'clientId' then return 'disabled'; end if;
 -- Scope exclusively to disabled-client-portal pilot. Never alter portal, notification, consent or contact grants.
 perform pg_advisory_xact_lock(hashtextextended('meta.delivery:'||event,0));
 perform pg_advisory_xact_lock(hashtextextended('meta.lead:'||account||':'||lead,0));
 fingerprint:=encode(sha256(convert_to((p-'deliveryId')::text,'UTF8')),'hex');
 select * into d from meta_intake_private.deliveries where event_id=event;
 if found and (d.account_id<>account or d.leadgen_id<>lead) then return 'conflict'; end if;
 select * into existing from meta_intake_private.receipts where account_id=account and leadgen_id=lead;
 if found then
  if existing.form_id<>form or existing.client_id<>b.client_id or existing.source_id<>b.source_id or existing.fingerprint<>fingerprint then return 'conflict'; end if;
  insert into meta_intake_private.deliveries values(event,account,lead) on conflict do nothing;
  return 'duplicate';
 end if;
 perform set_config('compass.crm_write','on',true);
 insert into public.inquiries(client_id,source_id,submission_id,name,email,phone,phone_e164,message,submitted_at,payload_sha256,email_status)
 values(b.client_id,b.source_id,'meta:'||encode(sha256(convert_to(account||':'||lead,'UTF8')),'hex'),btrim(name),email,phone,public.crm_phone_e164(phone),'Meta instant form submission (contact details received; not yet qualified)',submitted,fingerprint,'not_reported') returning id into i;
 insert into public.inquiry_events(client_id,inquiry_id,kind,to_status,actor_kind,actor_name,detail)
 values(b.client_id,i,'received','new','system','Meta lead intake',jsonb_build_object('account_id',account,'form_id',form,'leadgen_id',lead,'publisher_platform',p->'publisherPlatform','campaign_id',p->'campaignId','ad_id',p->'adId','adset_id',p->'adsetId','organic',p->'organic'));
 insert into meta_intake_private.receipts values(account,form,lead,b.client_id,b.source_id,i,fingerprint);
 insert into meta_intake_private.deliveries values(event,account,lead);
 perform set_config('compass.crm_write','',true);
 return 'saved';
end $$;
revoke all on function public.meta_intake_record(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.meta_intake_record(jsonb) to service_role;

-- Only the scoped adapter's service role can resolve the enabled account/form.
-- The write RPC independently revalidates binding and all gates under locks.
create function public.meta_intake_binding(p_account text,p_form text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare found_binding jsonb;
begin
 if public.crm_caller()<>'service' then raise exception 'forbidden' using errcode='42501'; end if;
 select jsonb_build_object('accountId',x.account_id,'formId',x.form_id,'clientId',x.client_id,'enabled',true)
 into found_binding from meta_intake_private.bindings x
 join public.inquiry_sources s on s.id=x.source_id and s.client_id=x.client_id and s.kind='meta_lead_form'
 join public.crm_lite_settings c on c.client_id=x.client_id
 where x.account_id=p_account and x.form_id=p_form and x.enabled and s.enabled and c.enabled and not c.portal_enabled;
 return found_binding;
end $$;
revoke all on function public.meta_intake_binding(text,text) from public,anon,authenticated,service_role;
grant execute on function public.meta_intake_binding(text,text) to service_role;
