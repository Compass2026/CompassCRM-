-- Team-only inventory of actual console access, separate from public listing accuracy.
create table public.client_business_profiles (
  client_id uuid not null references public.clients(id) on delete cascade,
  provider text not null check (provider in (
    'apple_business_connect', 'bbb', 'nextdoor', 'foursquare', 'yellow_pages',
    'manta', 'yelp', 'bing_places', 'chatgpt_business'
  )),
  access_status text not null default 'unchecked' check (
    access_status in ('unchecked','verified','pending','no_access','not_applicable')
  ),
  profile_url text check (profile_url is null or (length(profile_url) <= 2000 and profile_url ~ '^https://[^/[:space:]?#@]+')),
  manage_url text check (manage_url is null or (length(manage_url) <= 2000 and manage_url ~ '^https://[^/[:space:]?#@]+')),
  scope_note text not null default '' check (length(scope_note) <= 500),
  checked_at timestamptz,
  checked_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (client_id, provider),
  check (access_status not in ('verified','not_applicable') or length(btrim(scope_note)) > 0),
  check ((access_status = 'unchecked') = (checked_at is null))
);
alter table public.client_business_profiles enable row level security;
revoke all on public.client_business_profiles from public, anon, authenticated, service_role;
grant select, insert, update on public.client_business_profiles to authenticated;
create policy "team client_business_profiles" on public.client_business_profiles
  to authenticated using ((select public.is_team())) with check ((select public.is_team()));

create function public.stamp_client_business_profile() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    if new.client_id <> old.client_id or new.provider <> old.provider then
      raise exception 'A business profile record cannot be moved.' using errcode = '23514';
    end if;
  end if;
  new.updated_at := now();
  new.checked_at := case when new.access_status = 'unchecked' then null else new.updated_at end;
  new.checked_by := case when new.access_status = 'unchecked' then null else auth.uid() end;
  return new;
end;
$$;
revoke all on function public.stamp_client_business_profile() from public, anon, authenticated;
create trigger stamp_client_business_profile before insert or update on public.client_business_profiles
  for each row execute function public.stamp_client_business_profile();
