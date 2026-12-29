-- Candidate implementation for isolated migration rehearsal only.
-- Not installed in production. Existing Connect pilot access and CRM tables remain unchanged.
create schema if not exists connect_baseline_private;
revoke all on schema connect_baseline_private from public, anon, authenticated, service_role;

create table connect_baseline_private.baseline_settings (
  client_id uuid primary key references public.clients(id) on delete cascade,
  baseline_version text not null default '1.0-draft' check (baseline_version = '1.0-draft'),
  time_zone text not null,
  created_by uuid not null references public.team_members(id),
  created_at timestamptz not null default now(),
  outbound_enabled boolean not null default false check (not outbound_enabled),
  ai_actions_enabled boolean not null default false check (not ai_actions_enabled),
  billing_enabled boolean not null default false check (not billing_enabled)
);
alter table connect_baseline_private.baseline_settings enable row level security;
revoke all on connect_baseline_private.baseline_settings from public, anon, authenticated, service_role;

-- Internal setup is idempotent and cannot grant portal membership, connect a
-- channel, mutate a customer record, or change an existing configuration.
create function connect_baseline_private.prepare_baseline(p_client uuid, p_time_zone text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_actor uuid;
  v_row connect_baseline_private.baseline_settings%rowtype;
begin
  select t.id into v_actor from public.team_members t
    where t.auth_user_id = auth.uid() and t.role = 'admin';
  if v_actor is null then raise exception 'baseline_unavailable' using errcode = '42501'; end if;
  if p_client is null or not exists (select 1 from public.clients c where c.id=p_client)
    then raise exception 'baseline_unavailable' using errcode = '42501'; end if;
  if p_time_zone is null or length(p_time_zone)>100
    or (p_time_zone <> 'UTC' and p_time_zone !~ '^[A-Za-z_]+(/[A-Za-z0-9_+.-]+)+$')
    or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name=p_time_zone)
    then raise exception 'invalid_timezone' using errcode = '22023'; end if;
  insert into connect_baseline_private.baseline_settings(client_id, time_zone, created_by)
    values(p_client, p_time_zone, v_actor)
    on conflict (client_id) do nothing;
  select * into v_row from connect_baseline_private.baseline_settings where client_id=p_client;
  if v_row.time_zone is distinct from p_time_zone
    then raise exception 'baseline_already_prepared_with_different_timezone' using errcode='40001'; end if;
  return jsonb_build_object('client_id',v_row.client_id,'version',v_row.baseline_version,
    'time_zone',v_row.time_zone,'outbound_enabled',false,'ai_actions_enabled',false,'billing_enabled',false,
    'state','prepared_not_activated');
end
$$;

-- An administrator may inspect a chosen client's config. A customer may only
-- see its own active, explicitly granted pilot workspace. No user input can
-- create membership, expand scope or enable a channel.
create function connect_baseline_private.read_baseline(p_client uuid)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row connect_baseline_private.baseline_settings%rowtype;
begin
  if p_client is null or auth.uid() is null then return null; end if;
  if not exists (select 1 from public.team_members t where t.auth_user_id=auth.uid() and t.role='admin') and not exists (
    select 1 from public.portal_users u
    join public.connect_pilot_access a on a.portal_user_id=u.id and a.client_id=u.client_id
    join public.crm_lite_settings s on s.client_id=u.client_id
    where u.auth_user_id=auth.uid() and u.is_active and u.access_scope='leads_only'
      and u.client_id=p_client and p_client=public.portal_client_id()
      and s.enabled and s.portal_enabled and s.workspace_enabled
  ) then return null; end if;
  select * into v_row from connect_baseline_private.baseline_settings where client_id=p_client;
  if not found then return null; end if;
  return jsonb_build_object('client_id',v_row.client_id,'version',v_row.baseline_version,
    'time_zone',v_row.time_zone,'outbound_enabled',v_row.outbound_enabled,
    'ai_actions_enabled',v_row.ai_actions_enabled,'billing_enabled',v_row.billing_enabled,
    'state','prepared_not_activated');
end
$$;
revoke all on function connect_baseline_private.prepare_baseline(uuid,text) from public, anon, authenticated, service_role;
revoke all on function connect_baseline_private.read_baseline(uuid) from public, anon, authenticated, service_role;
-- Invoker RPC wrappers call only exact, authorization-checking private functions.
grant usage on schema connect_baseline_private to authenticated;
grant execute on function connect_baseline_private.prepare_baseline(uuid,text) to authenticated;
grant execute on function connect_baseline_private.read_baseline(uuid) to authenticated;
create function public.connect_baseline_prepare(p_client uuid,p_time_zone text)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp
as $$ select connect_baseline_private.prepare_baseline(p_client,p_time_zone) $$;
create function public.connect_baseline_read(p_client uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog,pg_temp
as $$ select connect_baseline_private.read_baseline(p_client) $$;
revoke all on function public.connect_baseline_prepare(uuid,text) from public, anon, authenticated, service_role;
revoke all on function public.connect_baseline_read(uuid) from public, anon, authenticated, service_role;
grant execute on function public.connect_baseline_prepare(uuid,text) to authenticated;
grant execute on function public.connect_baseline_read(uuid) to authenticated;
