-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_eligible(uuid)','49e0fa38a6c1835f088a68f0e2a5af96')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
CREATE OR REPLACE FUNCTION public.authority_eligible(cid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select exists(select 1 from clients c cross join authority_rollout r where c.id=cid
   and r.enabled and (r.all_eligible or cid=any(r.pilot_clients)) and not (cid=any(r.excluded_clients))
   and c.status in ('active','launching') and c.service_scope='full'
   and not exists(select from content_delegation_exclusions x where x.client_id=c.id and x.removed_at is null
      and (x.channel is null or x.channel in ('facebook','google_business')))
   and (select count(distinct e.service_key) from client_entitlements e where e.client_id=c.id and e.enabled
        and e.service_key in ('social_posts','gbp_posts','blog_posts'))=3
   and (select count(distinct a.platform) from social_accounts a where a.client_id=c.id and a.publish_enabled
      and a.publish_provider='zernio' and a.publish_verified_at is not null and a.publish_health->>'status'='healthy'
      and a.platform in ('facebook','google_business'))=2
   and exists(select from publisher_client_transports t where t.client_id=c.id and t.gbp_transport='zernio')
   and exists(select from core_keyword_lists k where k.client_id=c.id and k.status='approved')
   and (case when exists(select from client_brand_workspaces w where w.client_id=c.id) then
     not exists(select from client_brand_workspaces w where w.client_id=c.id and
       (w.status<>'approved' or w.facebook_account_id is null or not exists
         (select from core_keyword_lists k where k.client_id=c.id and k.brand_workspace_id=w.id and k.status='approved')))
     else exists(select from brand_boards b where b.client_id=c.id and b.status='approved') end))
$function$;
