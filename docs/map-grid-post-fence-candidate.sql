-- DRAFT ONLY: Forge's grid submission fence. NOT a migration; use the
-- official Supabase CLI to generate an approved migration filename after
-- review, replay, and a separate authorization. No cron or provider calls.
-- The default state is disabled, zero caps, empty approved profile list.
create table public.map_grid_post_gate (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  approved_profiles uuid[] not null default '{}',
  daily_checks integer not null default 0 check(daily_checks between 0 and 10000),
  weekly_checks integer not null default 0 check(weekly_checks between 0 and 20000),
  daily_usd numeric(8,4) not null default 0 check(daily_usd between 0 and 30),
  weekly_usd numeric(8,4) not null default 0 check(weekly_usd between 0 and 60),
  halt_reason text,
  check(daily_checks<=weekly_checks and daily_usd<=weekly_usd)
);
insert into public.map_grid_post_gate default values;
create table public.map_grid_post_batches (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.map_grid_runs(id) on delete restrict,
  check_ids uuid[] not null check(cardinality(check_ids) between 1 and 100),
  reserved_at timestamptz not null default now(),
  reserved_usd numeric(8,4) not null check(reserved_usd>0),
  state text not null default 'reserved' check(state in ('reserved','finished','not_sent','halted')),
  finished_at timestamptz,
  -- Keep no credentials/provider raw payloads; canonical check rows preserve receipts.
  check((state='reserved')=(finished_at is null))
);
create unique index map_grid_post_single_pending on public.map_grid_post_batches ((true)) where state='reserved';
create index map_grid_post_reserved_at on public.map_grid_post_batches(reserved_at);
create index map_grid_checks_unresolved on public.map_grid_checks(run_id) where state in ('unknown','posting');
alter table public.map_grid_post_gate enable row level security;
alter table public.map_grid_post_batches enable row level security;
revoke all on public.map_grid_post_gate,public.map_grid_post_batches from public,anon,authenticated,service_role;

-- Table writes only inside narrowly scoped service functions (or privileged
-- DBA's explicitly approved configuration/reconciliation). No automatic unhalt.
create function public.map_grid_post_status(p_profile_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare g public.map_grid_post_gate;
begin
  select * into strict g from public.map_grid_post_gate where singleton;
  if not g.enabled then return jsonb_build_object('allowed',false,'reason','disabled'); end if;
  if g.halt_reason is not null then return jsonb_build_object('allowed',false,'reason','circuit_open'); end if;
  if not (p_profile_id=any(g.approved_profiles)) or not exists(select 1 from public.map_grid_profiles where id=p_profile_id and enabled)
    then return jsonb_build_object('allowed',false,'reason','profile_not_approved'); end if;
  if exists(select 1 from public.map_grid_checks where state='unknown') or
     exists(select 1 from public.map_grid_checks c join public.map_grid_runs r on r.id=c.run_id
       where c.state='posting' and (r.status<>'running' or r.lease_until<=clock_timestamp()))
    then return jsonb_build_object('allowed',false,'reason','historical_unknown'); end if;
  return jsonb_build_object('allowed',true);
end $$;

create function public.map_grid_authorize_post(p_run_id uuid,p_lease timestamptz,p_check_ids uuid[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare g public.map_grid_post_gate; r public.map_grid_runs; policy jsonb;
  n integer:=cardinality(p_check_ids); batch uuid; reserve numeric;
  day_start timestamptz; week_start timestamptz; reserved_time timestamptz;
  day_checks bigint; week_checks bigint; day_usd numeric; week_usd numeric;
begin
  if n is null or n not between 1 and 100 or
    (select count(distinct x) from unnest(p_check_ids) as u(x))<>n
    then raise exception 'Invalid grid batch'; end if;
  -- Serialize reservation and receipt, not network. An outstanding permit
  -- never expires back to an available state (crash -> reconciliation).
  select * into strict g from public.map_grid_post_gate where singleton for update;
  select * into strict r from public.map_grid_runs where id=p_run_id;
  policy:=public.map_grid_post_status(r.profile_id);
  if not (policy->>'allowed')::boolean then return policy; end if;
  if p_lease is null or r.status<>'running' or r.lease_until<>p_lease or r.lease_until<=clock_timestamp()
    then return jsonb_build_object('allowed',false,'reason','lease_lost'); end if;
  if exists(select 1 from public.map_grid_post_batches where state='reserved')
    then return jsonb_build_object('allowed',false,'reason','busy'); end if;
  if (select count(*) from public.map_grid_checks where id=any(p_check_ids) and run_id=r.id and state='posting' and task_id is null)<>n
    then raise exception 'Grid claim no longer valid'; end if;
  -- Price guard: reserve 5x the observed $0.0006 standard check for
  -- conservative allowance. A provider-side daily cost ceiling and verified
  -- current tariff are required BEFORE any live activation. Never refund a
  -- reservation automatically (even a provably not-sent reservation).
  reserve:=n*0.003;
  reserved_time:=clock_timestamp();
  day_start:=date_trunc('day',reserved_time at time zone 'UTC') at time zone 'UTC';
  week_start:=date_trunc('week',reserved_time at time zone 'UTC') at time zone 'UTC';
  select coalesce(sum(cardinality(check_ids)),0),coalesce(sum(reserved_usd),0)
    into day_checks,day_usd from public.map_grid_post_batches where reserved_at>=day_start;
  select coalesce(sum(cardinality(check_ids)),0),coalesce(sum(reserved_usd),0)
    into week_checks,week_usd from public.map_grid_post_batches where reserved_at>=week_start;
  if day_checks+n>g.daily_checks or week_checks+n>g.weekly_checks
    or day_usd+reserve>g.daily_usd or week_usd+reserve>g.weekly_usd
    then return jsonb_build_object('allowed',false,'reason','budget_cap'); end if;
  insert into public.map_grid_post_batches(run_id,check_ids,reserved_usd,reserved_at)
    values(r.id,p_check_ids,reserve,reserved_time) returning id into batch;
  return jsonb_build_object('allowed',true,'batch_id',batch);
end $$;

create function public.map_grid_finish_post(p_batch_id uuid,p_receipts jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare b public.map_grid_post_batches; receipts_record record;
  n integer; halted boolean:=false; not_sent boolean;
begin
  perform 1 from public.map_grid_post_gate where singleton for update;
  select * into strict b from public.map_grid_post_batches where id=p_batch_id and state='reserved';
  n:=cardinality(b.check_ids);
  if jsonb_typeof(p_receipts)<>'array' or jsonb_array_length(p_receipts)<>n
    then raise exception 'Invalid receipt count'; end if;
  if (select count(distinct x.id) from jsonb_to_recordset(p_receipts) as x(id uuid))<>n or
    exists(select 1 from jsonb_to_recordset(p_receipts) as x(id uuid) where not(x.id=any(b.check_ids)))
    then raise exception 'Invalid receipt binding'; end if;
  not_sent:=not exists(select 1 from jsonb_to_recordset(p_receipts) as x(state text) where state is distinct from 'planned');
  for receipts_record in select * from jsonb_to_recordset(p_receipts) as x(id uuid,state text,task_id text,cost numeric,error text)
  loop
    if receipts_record.state is null or receipts_record.state not in ('queued','unknown','failed','planned')
      or receipts_record.cost is null or receipts_record.cost<0 or receipts_record.cost::text in ('NaN','Infinity','-Infinity')
      or (receipts_record.state='queued' and (receipts_record.task_id is null or length(receipts_record.task_id)=0))
      or (receipts_record.state<>'queued' and receipts_record.task_id is not null)
      or (receipts_record.state in ('planned','failed','unknown') and receipts_record.cost<>0)
      or (receipts_record.state='planned' and not not_sent)
      or (receipts_record.state='planned' and receipts_record.error is not null)
      then raise exception 'Invalid grid receipt'; end if;
    halted:=halted or receipts_record.state in ('unknown','failed') or receipts_record.error is not null or receipts_record.cost>0.003;
    update public.map_grid_checks set state=receipts_record.state,task_id=receipts_record.task_id,
      cost=receipts_record.cost,error=left(receipts_record.error,300)
      where id=receipts_record.id and run_id=b.run_id and state='posting';
    if not found then raise exception 'Grid claim changed; reconcile reservation'; end if;
  end loop;
  update public.map_grid_post_batches set state=case when not_sent then 'not_sent' when halted then 'halted' else 'finished' end,
    finished_at=clock_timestamp() where id=b.id;
  if halted then
    update public.map_grid_post_gate set halt_reason='receipt_reconciliation_required' where singleton;
    update public.map_grid_runs set error='Paid grid submission halted; inspect provider receipts before further submission' where id=b.run_id;
  end if;
end $$;
revoke all on function public.map_grid_post_status(uuid),public.map_grid_authorize_post(uuid,timestamptz,uuid[]),public.map_grid_finish_post(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.map_grid_post_status(uuid),public.map_grid_authorize_post(uuid,timestamptz,uuid[]),public.map_grid_finish_post(uuid,jsonb) to service_role;
