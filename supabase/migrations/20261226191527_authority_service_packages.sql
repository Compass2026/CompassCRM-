-- Operational scope only. Never create an agreement or a calendar from this
-- migration. Two owner-authorized legacy assignments use a separate private
-- transaction. No customer identifiers are embedded in this template.
set local lock_timeout = '3s';

create table public.client_authority_packages (
  client_id uuid primary key references public.clients(id) on delete cascade,
  package_key text not null default 'authority_weekly_v1' check (package_key = 'authority_weekly_v1'),
  source text not null check (source in ('onboarding', 'owner_directive')),
  source_ref text not null check (length(btrim(source_ref)) between 1 and 500),
  assigned_at timestamptz not null default now(),
  paused_at timestamptz,
  facebook_stills integer generated always as (3) stored,
  facebook_reels integer generated always as (2) stored,
  gbp_stills integer generated always as (5) stored,
  blogs integer generated always as (3) stored,
  monthly_refreshes integer generated always as (1) stored
);
comment on table public.client_authority_packages is
  'Internal weekly scope per eligible site. Monthly refreshes per site. Assignment alone starts no work and grants no billing or publishing permission.';
alter table public.client_authority_packages enable row level security;
revoke all on public.client_authority_packages from public, anon, authenticated, service_role;
grant select on public.client_authority_packages to authenticated;
create policy authority_packages_team_read on public.client_authority_packages
  for select to authenticated using ((select public.is_team()));

-- Use the existing checklist, including its human evidence and history rules.
-- No bulk enrollment of existing clients or completion on their behalf.
insert into public.onboarding_items
  (key, section, scope, sort_order, title, guidance, default_owner, required)
values ('authority_package', 'identity', 'client', 45,
  'Confirm Authority Engine service package and site coverage',
  'Check the assigned scope for each eligible site. Each week includes 3 Facebook stills, 2 Facebook Reels, 5 Google Business Profile stills and 3 blogs. Each month includes 1 webpage refresh. Confirm service scope, location limits and client approval requirements with evidence. Record exceptions before activation. This does not change billing or authorize publishing.',
  'TOM', true);

create function public.assign_new_authority_package() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'INSERT' and tg_relid = 'public.clients'::regclass and new.service_scope = 'full' then
    insert into public.client_authority_packages(client_id,source,source_ref)
    values (new.id,'onboarding','Full-service onboarding. Confirm scope and exceptions before rollout.')
    on conflict (client_id) do nothing;
  end if;
  return null;
end $$;
revoke all on function public.assign_new_authority_package() from public, anon, authenticated, service_role;
create trigger clients_zz_authority_package after insert on public.clients
  for each row when (new.service_scope = 'full') execute function public.assign_new_authority_package();

-- Called only within the existing privileged Authority routines. Preserve
-- legacy agreement-based enrollment. An explicit agreement or quota decision
-- cannot be overridden by an inferred default. No money or Stripe lookups.
create function public.authority_service_in_scope(p_client uuid) returns boolean
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from public.clients c
    left join public.client_authority_packages a on a.client_id=c.id
    where c.id=p_client and c.service_scope='full' and a.paused_at is null
      and (a.client_id is null or a.source='owner_directive' or exists (
        select from public.client_onboarding_items i where i.client_id=c.id
          and i.item_key='authority_package' and i.status='verified'
          and i.verified_by is not null and i.last_verified_at is not null))
      and not exists (
        select from public.client_entitlements e where e.client_id=c.id
          and e.service_key in ('social','gbp','social_posts','gbp_posts','blog_posts')
          and e.source <> 'none' and (not e.enabled or (e.service_kind='quota' and coalesce(e.quantity,0)<=0)))
      and (
        (a.client_id is not null and not exists(select from public.plans p where p.client_id=c.id and p.package_id is not null))
        or (select count(distinct e.service_key) from public.client_entitlements e where e.client_id=c.id and e.enabled
              and e.quantity>0 and e.service_key in ('social_posts','gbp_posts','blog_posts'))=3
      )
  )
$$;
revoke all on function public.authority_service_in_scope(uuid) from public, anon, authenticated, service_role;
