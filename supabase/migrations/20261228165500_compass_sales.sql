-- Compass agency sales, isolated from every client pipeline and customer inquiry.
-- An explicit admin records research and stage/communication evidence; this
-- migration has no sender, cron, integration, seed data, or client mutation.
create function public.compass_sales_key(value text) returns text
language sql immutable strict set search_path = '' as $$
  select regexp_replace(lower(btrim(value)), '[^a-z0-9]+', '', 'g')
$$;
create function public.compass_sales_host(value text) returns text
language sql immutable strict set search_path = '' as $$
  select nullif(regexp_replace(lower(btrim(value)), '^https?://(www\.)?([^/?#:]+).*$', '\2'), '')
$$;
revoke all on function public.compass_sales_key(text), public.compass_sales_host(text) from public, anon;
grant execute on function public.compass_sales_key(text), public.compass_sales_host(text) to authenticated;

create table public.compass_sales_prospects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  industry text not null check (char_length(btrim(industry)) between 1 and 120),
  city text not null check (char_length(btrim(city)) between 1 and 120),
  state text not null check (char_length(btrim(state)) between 1 and 80),
  website_url text check (website_url ~ '^https?://[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^[:space:]]*)?$' and length(website_url) <= 2048),
  business_key text generated always as (public.compass_sales_key(name) || '|' || public.compass_sales_key(city) || '|' || public.compass_sales_key(state)) stored,
  website_host text generated always as (public.compass_sales_host(website_url)) stored,
  search_text text generated always as (lower(name || ' ' || industry || ' ' || city || ' ' || state || ' ' || coalesce(website_url,''))) stored,
  source_url text not null check (source_url ~ '^https?://[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^[:space:]]*)?$' and length(source_url) <= 2048),
  evidence_note text not null check (char_length(btrim(evidence_note)) between 1 and 3000),
  evidence_url text check (evidence_url ~ '^https?://[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^[:space:]]*)?$' and length(evidence_url) <= 2048),
  researched_on date not null check (researched_on <= current_date),
  contact_name text check (char_length(btrim(contact_name)) between 1 and 120),
  contact_role text check (char_length(btrim(contact_role)) between 1 and 120),
  business_email text check (business_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' and length(business_email) <= 254),
  business_phone text check (char_length(btrim(business_phone)) between 1 and 40),
  contact_source_url text check (contact_source_url ~ '^https?://[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^[:space:]]*)?$' and length(contact_source_url) <= 2048),
  fit_score smallint check (fit_score between 0 and 100),
  fit_note text check (char_length(btrim(fit_note)) between 1 and 2000),
  conflict_status text not null default 'unchecked' check (conflict_status in ('unchecked','clear','blocked')),
  conflict_note text check (char_length(btrim(conflict_note)) between 1 and 1000),
  architect_status text not null default 'not_started' check (architect_status in ('not_started','draft','ready_for_sales','needs_update')),
  architect_date date check (architect_date <= current_date),
  architect_summary text check (char_length(btrim(architect_summary)) between 1 and 4000),
  architect_result_url text check (architect_result_url ~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^[:space:]]*)?$' and length(architect_result_url) <= 2048),
  architect_evidence_url text check (architect_evidence_url ~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^[:space:]]*)?$' and length(architect_evidence_url) <= 2048),
  stage text not null default 'discovered' check (stage in ('discovered','qualified','outreach_approved','contacted','responded','meeting_booked','proposal','won','lost')),
  next_owner text not null default 'Scout' check (char_length(btrim(next_owner)) between 1 and 100),
  next_action text not null check (char_length(btrim(next_action)) <= 1000),
  due_on date,
  deal_value_cents bigint check (deal_value_cents between 0 and 99999999999),
  suppression_reason text check (char_length(btrim(suppression_reason)) between 1 and 1000),
  suppressed_at timestamptz,
  last_change_note text not null check (char_length(btrim(last_change_note)) between 1 and 2000),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  revision integer not null default 1 check (revision > 0),
  check (public.compass_sales_key(name) <> '' and public.compass_sales_key(city) <> '' and public.compass_sales_key(state) <> ''),
  check ((fit_score is null) = (fit_note is null)),
  check (conflict_status = 'unchecked' or conflict_note is not null),
  check ((contact_name is null and contact_role is null and business_email is null and business_phone is null) or contact_source_url is not null),
  check (stage in ('won','lost') or char_length(btrim(next_action)) > 0),
  check (stage in ('discovered','lost','won') or (fit_score >= 80 and fit_score is not null and conflict_status = 'clear')),
  check (stage not in ('outreach_approved','contacted','responded','meeting_booked','proposal','won') or (contact_source_url is not null and (business_email is not null or business_phone is not null))),
  check (architect_status <> 'not_started' or (architect_summary is null and architect_date is null and architect_result_url is null and architect_evidence_url is null)),
  check (architect_status = 'not_started' or (architect_summary is not null and architect_date is not null)),
  check (architect_status <> 'ready_for_sales' or architect_result_url is not null),
  check ((suppression_reason is null) = (suppressed_at is null)),
  check (suppressed_at is null or stage in ('won','lost'))
);
create unique index compass_sales_prospect_identity on public.compass_sales_prospects(business_key);
create unique index compass_sales_prospect_website on public.compass_sales_prospects(website_host) where website_host is not null;
create index compass_sales_prospect_recent on public.compass_sales_prospects(updated_at desc, id);
create index compass_sales_prospect_stage_recent on public.compass_sales_prospects(stage, updated_at desc, id);

create table public.compass_sales_history (
  prospect_id uuid not null references public.compass_sales_prospects(id) on delete restrict,
  revision integer not null check (revision > 0),
  actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  event_kind text not null check (event_kind in ('intake','architect_audit','stage_change','suppression','prospect_update')),
  from_stage text,
  to_stage text not null,
  change_note text not null,
  snapshot jsonb not null,
  primary key (prospect_id, revision)
);
alter table public.compass_sales_prospects enable row level security;
alter table public.compass_sales_history enable row level security;
revoke all on public.compass_sales_prospects, public.compass_sales_history from public, anon, authenticated, service_role;
grant select on public.compass_sales_prospects, public.compass_sales_history to authenticated;
grant insert (name,industry,city,state,website_url,source_url,evidence_url,evidence_note,researched_on,contact_name,contact_role,business_email,business_phone,contact_source_url,fit_score,fit_note,conflict_status,conflict_note,architect_status,architect_date,architect_summary,architect_result_url,architect_evidence_url,next_owner,next_action,due_on,deal_value_cents,last_change_note) on public.compass_sales_prospects to authenticated;
grant update (name,industry,city,state,website_url,source_url,evidence_url,evidence_note,researched_on,contact_name,contact_role,business_email,business_phone,contact_source_url,fit_score,fit_note,conflict_status,conflict_note,architect_status,architect_date,architect_summary,architect_result_url,architect_evidence_url,stage,next_owner,next_action,due_on,deal_value_cents,suppression_reason,last_change_note) on public.compass_sales_prospects to authenticated;
create policy "admin reads prospects" on public.compass_sales_prospects for select to authenticated using ((select public.is_team_admin()));
create policy "admin records prospects" on public.compass_sales_prospects for insert to authenticated with check ((select public.is_team_admin()));
create policy "admin changes prospects" on public.compass_sales_prospects for update to authenticated using ((select public.is_team_admin())) with check ((select public.is_team_admin()));
create policy "admin reads sales history" on public.compass_sales_history for select to authenticated using ((select public.is_team_admin()));

create function public.compass_sales_prepare_write() returns trigger
language plpgsql set search_path = '' as $$
declare
  actor uuid := auth.uid();
  sequence text[] := array['discovered','qualified','outreach_approved','contacted','responded','meeting_booked','proposal','won'];
begin
  if actor is null or not public.is_team_admin() then
    raise exception 'sales_admin_required' using errcode='42501';
  end if;
  -- Existing customer rows remain untouched. Detect collisions conservatively,
  -- including paused clients, by official site and exact normalized identity.
  if (tg_op = 'INSERT' or new.name is distinct from old.name or new.city is distinct from old.city or new.state is distinct from old.state or new.website_url is distinct from old.website_url)
    and exists (select 1 from public.clients c where c.status::text in ('active','launching','paused') and (
      (new.website_url is not null and public.compass_sales_host(c.website_url) = public.compass_sales_host(new.website_url))
      or ((public.compass_sales_key(c.name) = public.compass_sales_key(new.name) or public.compass_sales_key(c.dba) = public.compass_sales_key(new.name))
        and public.compass_sales_key(c.city) = public.compass_sales_key(new.city) and public.compass_sales_key(c.state) = public.compass_sales_key(new.state))
    )) then
    raise exception 'existing_client' using errcode='23505';
  end if;
  if tg_op = 'INSERT' then
    new.stage := 'discovered';
    new.created_by := actor;
    new.created_at := clock_timestamp();
    new.revision := 1;
  else
    if new.last_change_note = old.last_change_note then
      raise exception 'new_change_note_required' using errcode='23514';
    end if;
    if old.suppressed_at is not null then
      if new.suppression_reason is distinct from old.suppression_reason then
        raise exception 'suppression_cannot_be_removed' using errcode='23514';
      end if;
      new.suppressed_at := old.suppressed_at;
    elsif new.suppression_reason is not null then
      new.suppressed_at := clock_timestamp();
      new.stage := case when old.stage='won' then 'won' else 'lost' end;
      new.next_action := '';
      new.due_on := null;
    end if;
    if new.stage is distinct from old.stage and (
      old.stage in ('won','lost') or (new.stage <> 'lost' and
        array_position(sequence,new.stage) is distinct from array_position(sequence,old.stage)+1)
    ) then
      raise exception 'invalid_stage_transition' using errcode='23514';
    end if;
    new.revision := old.revision + 1;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_by := actor;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.compass_sales_prepare_write() from public, anon, authenticated, service_role;
create trigger compass_sales_prepare before insert or update on public.compass_sales_prospects
  for each row execute function public.compass_sales_prepare_write();

-- A definer trigger can append only the actual resulting row/actor, not an
-- arbitrary caller-supplied history entry. No caller has direct INSERT rights.
create function public.compass_sales_append_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or new.updated_by is distinct from auth.uid() then
    raise exception 'sales_actor_required' using errcode='42501';
  end if;
  insert into public.compass_sales_history(prospect_id,revision,actor_id,recorded_at,event_kind,from_stage,to_stage,change_note,snapshot)
  values (new.id,new.revision,new.updated_by,new.updated_at,
    case when tg_op='INSERT' then 'intake'
      when new.suppressed_at is distinct from old.suppressed_at then 'suppression'
      when (new.architect_status,new.architect_date,new.architect_summary,new.architect_result_url,new.architect_evidence_url)
        is distinct from (old.architect_status,old.architect_date,old.architect_summary,old.architect_result_url,old.architect_evidence_url) then 'architect_audit'
      when new.stage is distinct from old.stage then 'stage_change'
      else 'prospect_update' end,
    case when tg_op='UPDATE' then old.stage else null end,new.stage,new.last_change_note,to_jsonb(new));
  return null;
end $$;
revoke all on function public.compass_sales_append_history() from public, anon, authenticated, service_role;
create trigger compass_sales_audit after insert or update on public.compass_sales_prospects
  for each row execute function public.compass_sales_append_history();

comment on table public.compass_sales_prospects is 'Compass agency-owned prospecting, not client-facing CRM or automated outreach. Admin only.';
comment on table public.compass_sales_history is 'Append-only provenance for explicitly recorded actions; never an automatic delivery receipt.';
