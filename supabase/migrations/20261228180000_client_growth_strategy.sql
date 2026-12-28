-- Navigator's private, versioned quarterly planning notes. This is not a
-- publish/approval/billing ledger. Reuses the client, reporting and delivery
-- records without changing any of their workflows or seeding live data.
create table if not exists public.client_growth_strategy_revisions (
  client_id uuid not null references public.clients(id) on delete restrict,
  quarter_start date not null check (quarter_start between date '2000-01-01' and date '2100-10-01'
    and extract(day from quarter_start)=1 and extract(month from quarter_start) in (1,4,7,10)),
  revision integer not null check (revision between 1 and 10000),
  source_url text not null check (char_length(source_url) <= 2048 and
    source_url ~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^[:space:]]*)?$'),
  goal text not null check (char_length(btrim(goal)) between 1 and 2000),
  research_notes text not null check (char_length(btrim(research_notes)) between 1 and 3000),
  month_one text not null check (char_length(btrim(month_one)) between 1 and 3000),
  month_two text not null check (char_length(btrim(month_two)) between 1 and 3000),
  month_three text not null check (char_length(btrim(month_three)) between 1 and 3000),
  measure_plan text not null check (char_length(btrim(measure_plan)) between 1 and 2000),
  decision_notes text not null check (char_length(btrim(decision_notes)) between 1 and 2000),
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(client_id,quarter_start,revision)
);

alter table public.client_growth_strategy_revisions enable row level security;
revoke all on public.client_growth_strategy_revisions from public,anon,authenticated,service_role;
grant select on public.client_growth_strategy_revisions to authenticated;
grant insert (client_id,quarter_start,revision,source_url,goal,research_notes,month_one,month_two,month_three,measure_plan,decision_notes)
  on public.client_growth_strategy_revisions to authenticated;
drop policy if exists strategy_team_read on public.client_growth_strategy_revisions;
create policy strategy_team_read on public.client_growth_strategy_revisions for select to authenticated
  using ((select public.is_team()));
drop policy if exists strategy_team_insert on public.client_growth_strategy_revisions;
create policy strategy_team_insert on public.client_growth_strategy_revisions for insert to authenticated
  with check ((select public.is_team()) and recorded_by = (select auth.uid()));

-- The signed-in team writer owns attribution. No service-role access, updates,
-- deletes or impersonation. A concurrent stale insert collides on the primary
-- key; the caller must reload rather than overwrite the latest version.
create or replace function public.client_growth_strategy_stamp()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare next_revision integer;
begin
  if auth.uid() is null or not public.is_team() then
    raise exception 'strategy_team_required' using errcode='42501';
  end if;
  if not exists (select 1 from public.clients where id=new.client_id and service_scope='full') then
    raise exception 'strategy_full_service_required' using errcode='23514';
  end if;
  select coalesce(max(revision),0)+1 into next_revision
    from public.client_growth_strategy_revisions
    where client_id=new.client_id and quarter_start=new.quarter_start;
  if new.revision <> next_revision then
    raise exception 'strategy_stale_revision' using errcode='23505';
  end if;
  new.recorded_by := auth.uid();
  new.recorded_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.client_growth_strategy_stamp() from public,anon,authenticated,service_role;
drop trigger if exists client_growth_strategy_stamp on public.client_growth_strategy_revisions;
create trigger client_growth_strategy_stamp before insert on public.client_growth_strategy_revisions
  for each row execute function public.client_growth_strategy_stamp();

comment on table public.client_growth_strategy_revisions is
  'Internal draft planning only; append-only by client/quarter/version. A source link or decision note is not authorization to spend or publish.';
