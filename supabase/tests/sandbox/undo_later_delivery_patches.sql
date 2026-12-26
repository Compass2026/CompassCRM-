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

-- V3 adds a per-day index and team report over retired_at. These are
-- later dependencies of the weekly columns being rolled back in this test.
drop view social_history_authority_performance;
drop index authority_slot_day;
drop trigger zz_authority_slot on content_plan_items;
alter table delivery_standards disable trigger delivery_standards_guard;
delete from delivery_standards where version=3;
alter table delivery_standards enable trigger delivery_standards_guard;
