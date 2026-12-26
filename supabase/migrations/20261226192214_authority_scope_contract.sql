-- Use the existing service contract. Missing service definitions fail closed.
create or replace function public.authority_service_in_scope(p_client uuid) returns boolean
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  with scope as materialized (
    select service_key, kind, enabled, source, quantity, package_id
    from public.client_entitlements_for(p_client)
    where client_id=p_client and service_key in ('social','gbp','social_posts','gbp_posts','blog_posts')
  )
  select exists (
    select from public.clients c
    left join public.client_authority_packages a on a.client_id=c.id
    where c.id=p_client and (select count(distinct service_key) from scope)=5
       and c.service_scope='full' and a.paused_at is null
      and (a.client_id is null or a.source='owner_directive' or exists (
        select from public.client_onboarding_items i where i.client_id=c.id
          and i.item_key='authority_package' and i.status='verified'
          and i.verified_by is not null and i.last_verified_at is not null))
      and not exists (
        select from scope e where e.source <> 'none' and (not e.enabled or (e.kind='quota' and coalesce(e.quantity,0)<=0)))
      and (
        (a.client_id is not null and not exists(select from scope p where p.package_id is not null))
        or (select count(distinct e.service_key) from scope e where e.enabled
              and e.quantity>0 and e.service_key in ('social_posts','gbp_posts','blog_posts'))=3
      )
  )
$$;
revoke all on function public.authority_service_in_scope(uuid) from public, anon, authenticated, service_role;
