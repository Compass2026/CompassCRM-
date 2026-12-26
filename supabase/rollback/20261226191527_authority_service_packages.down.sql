-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('assign_new_authority_package()','90e796e40fa4f610e6b8d3484961020a'),
  ('authority_service_in_scope(uuid)','c988855ef75c06562f63630bcf5f318f')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
do $guard$ begin if exists(select from client_authority_packages) or exists(select from client_onboarding_items where item_key='authority_package') then raise exception 'In use. Preserve records and reconcile manually.'; end if; end $guard$;
drop trigger clients_zz_authority_package on clients;
delete from onboarding_items where key='authority_package';
drop function public.assign_new_authority_package();
drop function public.authority_service_in_scope(uuid);
drop table client_authority_packages;
