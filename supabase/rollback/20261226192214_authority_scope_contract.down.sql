-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_service_in_scope(uuid)','2696da8c855989b45e85c98e84f9e34f')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
CREATE OR REPLACE FUNCTION public.authority_service_in_scope(p_client uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
$function$;
