-- Both the V3 planner and the operational service package must be installed.
-- Replace only the legacy agreement check. Keep rollout, exclusion, approval,
-- keyword, destination, site and overlap gates intact.
do $bridge$
declare
  fn text := pg_get_functiondef('public.authority_eligible(uuid)'::regprocedure);
  old_scope constant text := $old$(select count(distinct e.service_key) from client_entitlements e where e.client_id=c.id and e.enabled
        and e.service_key in ('social_posts','gbp_posts','blog_posts'))=3$old$;
begin
  if to_regprocedure('public.authority_service_in_scope(uuid)') is null
     or cardinality(string_to_array(fn,old_scope)) <> 2 then
    raise exception 'Review package and Authority prerequisites before changing enrollment';
  end if;
  execute replace(fn,old_scope,'public.authority_service_in_scope(c.id)');
end $bridge$;
