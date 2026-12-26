-- Sandbox harness only (never a migration). weekly_delivery_standard.test.sql
-- replays the 20261030180000 rollback on today's schema. Rolling back in
-- reverse order would first undo later releases that patched the functions
-- that rollback restores exactly; this undoes only those patches, inside the
-- caller's transaction:
--   20261120210000 (not delivered by decision): delivery_targets_monthly
--   skips slots closed as not delivered.
do $undo$
declare src text := pg_get_functiondef('public.delivery_targets_monthly(uuid,date)'::regprocedure);
begin
  if strpos(src, 'not_delivered_at') = 0 then return; end if;
  src := replace(src, E'\n      and pi.not_delivered_at is null', '');
  src := replace(src, ' and pi.not_delivered_at is null', '');
  execute src;
end
$undo$;

-- 20261226194435 filters both worker loops. Remove only that later change
-- when checking the historical rollback against its original function hash.
do $undo$
declare
  src text := pg_get_functiondef('public.create_weekly_blog_tasks()'::regprocedure);
  predicate text := 'and not exists (select 1 from public.client_authority_packages ap where ap.client_id = cl.id and ap.paused_at is not null)' || chr(10) || '      ';
begin
  if to_regclass('public.client_authority_packages') is null then return; end if;
  if to_regprocedure('public.authority_new_work(uuid)') is not null then
    predicate := 'and public.authority_new_work(cl.id)' || chr(10) || '      ';
  end if;
  if cardinality(string_to_array(src, predicate)) <> 3 then
    raise exception 'Expected two package pause checks in weekly drafts';
  end if;
  execute replace(src, predicate, '');
end
$undo$;
-- V3 adds a per-day index and team report over retired_at. These are
-- later dependencies of the weekly columns being rolled back in this test.
drop view social_history_authority_performance;
drop index authority_slot_day;
drop trigger zz_authority_slot on content_plan_items;
alter table delivery_standards disable trigger delivery_standards_guard;
-- Remove only later fictional package standards inside this rollback test.
alter table client_authority_packages drop constraint client_authority_packages_standard_code_fkey;
delete from authority_standards;
delete from delivery_standards where version=3;
alter table delivery_standards enable trigger delivery_standards_guard;

-- Strip the two later package/approved-site predicates before the historical
-- function hash check. Its transaction is always rolled back by the caller.
do $undo$
declare src text:=pg_get_functiondef('public.plan_delivery_month(uuid,date)'::regprocedure);
begin
 if to_regprocedure('public.authority_new_work(uuid)') is null then return; end if;
 src:=replace(src,$m$and (x.deliverable<>'page_refreshes' or (client_weekly_delivery_standard(p_client_id,m_end-1)).version is distinct from 3
        or public.authority_refresh_allowed(p_client_id,x.brand_workspace_id))
     $m$,'');
 src:=replace(src,$m$  if p_client_id is not null and not public.authority_new_work(p_client_id) then raise notice 'New work blocked by package pause, exclusion or missing package'; return 0; end if;$m$||chr(10),'');
 src:=replace(src,$m$ and (x.brand_workspace_id is null or exists(select 1 from client_brand_workspaces bw where bw.id=x.brand_workspace_id and bw.status='approved'))$m$,'');
 execute src;
end $undo$;
