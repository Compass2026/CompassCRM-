-- No backfill. A scheduled failure opens a single incident. New failures
-- refresh its text and completed tasks stay in history.
create unique index rank_sync_open_incident on public.tasks(client_id,key)
 where key='rank-sync:failed' and status<>'done';
create function public.rank_sync_alert() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare details text;
begin
 if not public.authority_new_work(new.client_id) then return null; end if;
 details:='Run '||new.id||' at '||to_char(new.started_at at time zone 'America/Chicago','YYYY-MM-DD HH24:MI')||' CT. '
   ||case when coalesce(new.error,'') ~ '(^|[^0-9])402([^0-9]|$)' then 'DataForSEO returned 402. Check account balance and payment status before retrying.'
          else 'Inspect the failed rank run and provider response before retrying.' end;
 insert into public.tasks(client_id,key,owner,status,title,notes,due_date)
 values(new.client_id,'rank-sync:failed','TOM','open','Scheduled rank check failed',details,(now() at time zone 'America/Chicago')::date)
 on conflict(client_id,key) where key='rank-sync:failed' and status<>'done'
 do update set notes=excluded.notes,due_date=excluded.due_date where tasks.notes is distinct from excluded.notes;
 return null;
exception when others then
 raise warning 'Rank incident recording failed for run %, SQLSTATE %',new.id,sqlstate;
 return null;
end $$;
revoke all on function public.rank_sync_alert() from public,anon,authenticated,service_role;
create trigger rank_sync_failure after insert or update of status,error on public.rank_runs
 for each row when(new.triggered_by='cron' and new.status='failed') execute function public.rank_sync_alert();

create table public.authority_rollout_history(
 id bigint generated always as identity primary key,
 changed_at timestamptz not null default clock_timestamp(),
 actor uuid references public.team_members, db_actor text not null,
 before_state jsonb, after_state jsonb
);
alter table public.authority_rollout_history enable row level security;
revoke all on public.authority_rollout_history from public,anon,authenticated,service_role;
grant select on public.authority_rollout_history to authenticated;
create policy rollout_history_read on public.authority_rollout_history for select to authenticated using ((select public.is_team()));
create function public.authority_audit_rollout() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if to_jsonb(old) is distinct from to_jsonb(new) then
  insert into public.authority_rollout_history(actor,db_actor,before_state,after_state)
   values(public.task_actor(),session_user,to_jsonb(old),to_jsonb(new));
 end if;
 return null;
end $$;
revoke all on function public.authority_audit_rollout() from public,anon,authenticated,service_role;
create trigger authority_rollout_changes after insert or update or delete on public.authority_rollout
 for each row execute function public.authority_audit_rollout();
