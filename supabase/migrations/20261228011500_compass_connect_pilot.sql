-- A grant belongs to one active leads-only membership AND its original client.
-- Empty by default. No enrollment, reporting access or outbound actions here.
create table public.connect_pilot_access (
  portal_user_id uuid primary key references public.portal_users(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  granted_at timestamptz not null default now()
);
alter table public.connect_pilot_access enable row level security;
revoke all on public.connect_pilot_access from public, anon, authenticated;

-- Keep the existing column order, predicates and grants. A null feed selects
-- the existing experience. An enrolled workspace with no publications gets [].
create or replace view public.portal_crm_lite with (security_invoker=false, security_barrier=true) as
select s.client_id, s.portal_enabled, s.workspace_enabled,
  case when s.workspace_enabled and exists (
    select 1 from public.connect_pilot_access a
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where a.client_id=s.client_id and u.auth_user_id=(select auth.uid())
      and u.is_active and u.access_scope='leads_only'
  ) then coalesce((
    select jsonb_agg(jsonb_build_object('title', item.title, 'url', item.url,
      'date', item.published_at) order by item.published_at desc, item.url)
    from (
      select distinct on (p.url) p.title, p.url, p.published_at
      from public.content_posts p
      where p.client_id=s.client_id and p.status='published' and p.origin='compass'
        and p.published_at <= (now() at time zone 'America/Chicago')::date
        and p.url ~ '^https://[a-zA-Z0-9.-]+/[a-zA-Z0-9_./%-]+$'
        and exists (
          select 1 from public.inquiry_sources src
          where src.client_id=s.client_id and src.enabled and src.site_url like 'https://%'
            and regexp_replace(lower(split_part(src.site_url,'/',3)), '^www[.]', '') =
                regexp_replace(lower(split_part(p.url,'/',3)), '^www[.]', '')
        )
      order by p.url, p.published_at desc, p.id
    ) item
  ), '[]'::jsonb) end as connect_articles
from public.crm_lite_settings s
where s.client_id=(select public.portal_client_id()) and s.enabled and s.portal_enabled;

revoke all on public.portal_crm_lite from public, anon, authenticated;
grant select on public.portal_crm_lite to authenticated;
