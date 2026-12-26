-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_audit_rollout()','2d534da588dae7f9114f6954bbc68e3d'),
  ('rank_sync_alert()','0784d539535f23cb37e24f0de012bd77')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
do $guard$ begin if exists(select from authority_rollout_history) or exists(select from tasks where key='rank-sync:failed') then raise exception 'In use. Preserve records and reconcile manually.'; end if; end $guard$;
drop trigger authority_rollout_changes on authority_rollout;
drop trigger rank_sync_failure on rank_runs;
drop index rank_sync_open_incident;
drop table authority_rollout_history;
drop function public.authority_audit_rollout();
drop function public.rank_sync_alert();
