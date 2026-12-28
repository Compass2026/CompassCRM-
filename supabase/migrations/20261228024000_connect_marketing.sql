-- Approved channel metadata only. Never grant access to this internal projection.
create schema if not exists connect_private;
revoke all on schema connect_private from public, anon, authenticated;
create view connect_private.approved_channels with (security_barrier=true) as
select s.client_id,
    (
      select jsonb_agg(jsonb_build_object('platform',c.platform,
        'state',coalesce((
          select case when bool_or(a.publish_enabled and a.publish_verified_at is not null
            and a.publish_health->>'status'='healthy' and a.publish_page_id is not null) then 'enabled'
            when bool_or(a.publish_enabled) then 'check' else 'off' end
          from public.social_accounts a where a.client_id=s.client_id and a.platform::text=c.platform
          having count(*)>0
        ),'missing'),
        'posts',coalesce((
          select jsonb_agg(jsonb_build_object('state',p.state,'at',p.event_at,'url',p.url) order by p.event_at desc)
          from (
            select sp.publish_status::text as state,
              case when sp.publish_status::text='published' then sp.published_at else sp.scheduled_at end event_at,
              case when sp.publish_status::text='published' then sp.published_url end url
            from public.social_posts sp join public.social_accounts a on a.id=sp.social_account_id
              and a.client_id=sp.client_id and a.platform::text=sp.platform::text
            where sp.client_id=s.client_id and sp.platform::text=c.platform
              and sp.review_status::text='approved' and sp.approved_hash is not null
              and sp.approved_destination=c.platform||':'||a.publish_page_id
              and ((sp.publish_status::text='published' and sp.published_at<=now() and nullif(sp.external_post_id,'') is not null
                and ((c.platform='facebook' and sp.published_url ~ '^https://(www[.])?facebook[.]com/[0-9]+_[0-9]+$')
                  or (c.platform='google_business' and sp.published_url ~ '^https://local[.]google[.]com/place[?]id=[0-9]+&use=posts&lpsid=[a-zA-Z0-9_-]+$')))
              or (sp.publish_status::text='scheduled' and sp.scheduled_at>now() and a.publish_enabled
                and a.publish_verified_at is not null and a.publish_health->>'status'='healthy'))
          ) p
        ),'[]'::jsonb)
      ) order by c.platform)
      from (values ('facebook'),('google_business')) c(platform)
    ) as channels
from public.crm_lite_settings s
where s.enabled and s.workspace_enabled and s.portal_enabled
  and s.client_id=(select public.portal_client_id())
  and exists (
    select 1 from public.connect_pilot_access a
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where a.client_id=s.client_id and u.auth_user_id=(select auth.uid())
      and u.is_active and u.access_scope='leads_only'
  );
revoke all on connect_private.approved_channels from public,anon,authenticated;

-- Narrow pilot projection. No notes, post copy, drafts, credentials or account identifiers.
create or replace view public.portal_crm_lite with (security_invoker=false, security_barrier=true) as
select s.client_id, s.portal_enabled, s.workspace_enabled,
  case when allowed.pilot then coalesce((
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
  ), '[]'::jsonb) end as connect_articles,
  case when allowed.pilot then jsonb_build_object(
    'sites',coalesce((
      select jsonb_agg(jsonb_build_object(
        'host',h.host,
        'pushed',(select max(t.last_pushed_at) from public.sites t
          where t.client_id=s.client_id and t.last_pushed_at<=now()
            and regexp_replace(lower(split_part(t.url,'/',3)),'^www[.]','')=h.host),
        'traffic',(select jsonb_build_object('start',g.period,'end',g.period_end,
          'sessions',g.data#>'{values,website_sessions}','views',g.data#>'{values,website_pageviews}')
          from public.ga4_performance_imports g
          where g.client_id=s.client_id and lower(g.data->>'host')=h.host
          and g.period_end between g.period and (now() at time zone 'America/Chicago')::date
          order by g.period_end desc,g.created_at desc limit 1),
        'search',(select jsonb_build_object('start',g.period,'end',g.period_end,
          'clicks',g.data#>'{values,search_clicks}','impressions',g.data#>'{values,search_impressions}')
          from public.gsc_performance_imports g
          where g.client_id=s.client_id and lower(g.property)='sc-domain:'||h.host
          and g.data->>'aggregation'='byProperty' and g.data->>'search_type'='web'
          and g.period_end between g.period and (now() at time zone 'America/Chicago')::date
          order by g.period_end desc,g.created_at desc limit 1),
        'ranks',coalesce((
          select jsonb_agg(jsonb_build_object('kind',r.kind,'at',r.checked,'tracked',r.tracked,'placed',r.placed) order by r.kind)
          from (
            select distinct on (b.result_type) b.result_type::text kind,max(b.recorded_at) checked,
              count(distinct b.keyword_id) tracked,
              count(distinct b.keyword_id) filter(where b.position between 1 and
                case when b.result_type::text='organic' then 10 else 3 end) placed
            from public.rank_snapshots b
            join public.rank_runs run on run.id=b.run_id and run.client_id=s.client_id and run.status::text='complete'
            join public.keywords k on k.id=b.keyword_id and k.client_id=s.client_id
            where b.site_host=h.host and b.result_type::text in ('organic','map_pack') and b.recorded_at<=now()
            group by b.result_type,b.run_id order by b.result_type,max(b.recorded_at) desc,b.run_id
          ) r
        ),'[]'::jsonb)
      ) order by h.host)
      from (
        select distinct regexp_replace(lower(split_part(src.site_url,'/',3)),'^www[.]','') host
        from public.inquiry_sources src where src.client_id=s.client_id and src.enabled
          and src.site_url ~ '^https://[a-zA-Z0-9.-]+(/|$)'
      ) h
    ),'[]'::jsonb),
    'channels',(select x.channels from connect_private.approved_channels x where x.client_id=s.client_id)
  ) end as connect_marketing
from public.crm_lite_settings s
cross join lateral (select s.workspace_enabled and exists (
    select 1 from public.connect_pilot_access a
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where a.client_id=s.client_id and u.auth_user_id=(select auth.uid())
      and u.is_active and u.access_scope='leads_only'
  ) as pilot) allowed
where s.client_id=(select public.portal_client_id()) and s.enabled and s.portal_enabled;

revoke all on public.portal_crm_lite from public, anon, authenticated;
grant select on public.portal_crm_lite to authenticated;
