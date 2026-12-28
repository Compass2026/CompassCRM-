-- Store public, same-site editorial headers separately from private review assets.
create table connect_private.article_media (
  client_id uuid not null references public.clients(id) on delete cascade,
  url text not null,
  image_path text not null check (image_path ~ '^/blog/images/[a-zA-Z0-9_-]+[.](webp|png|jpe?g)$'),
  primary key(client_id,url)
);
alter table connect_private.article_media enable row level security;
revoke all on connect_private.article_media from public,anon,authenticated;

-- Keep keyword tracking internal. Both Connect readers use this projection.
create or replace view connect_private.workspace_data with (security_barrier=true) as
select s.preview, s.client_id, s.portal_enabled, s.workspace_enabled,
  case when s.pilot then coalesce((
    select jsonb_agg(jsonb_build_object('title', item.title, 'url', item.url,
      'date', item.published_at, 'image', (select m.image_path from connect_private.article_media m
        where m.client_id=s.client_id and m.url=item.url)) order by item.published_at desc, item.url)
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
  case when s.pilot then jsonb_build_object(
    'sites',coalesce((
      select jsonb_agg(jsonb_build_object(
        'host',h.host,
        'pushed',(select max(t.last_pushed_at) from public.sites t
          where t.client_id=s.client_id and t.last_pushed_at<=now()
            and regexp_replace(lower(split_part(t.url,'/',3)),'^www[.]','')=h.host),
        'trafficHistory',(select jsonb_agg(r.point order by r.period_end) from (
          select distinct on (g.period,g.period_end) g.period_end, jsonb_build_object('start',g.period,'end',g.period_end,
          'sessions',g.data#>'{values,website_sessions}','views',g.data#>'{values,website_pageviews}') as point
          from public.ga4_performance_imports g
          where g.client_id=s.client_id and lower(g.data->>'host')=h.host
          and g.period_end between g.period and (now() at time zone 'America/Chicago')::date
          and extract(day from g.period)=1
          and g.period >= date_trunc('month', now() at time zone 'America/Chicago')::date - interval '3 months'
          order by g.period,g.period_end,g.created_at desc
        ) r),
        'searchHistory',(select jsonb_agg(r.point order by r.period_end) from (
          select distinct on (g.period,g.period_end) g.period_end, jsonb_build_object('start',g.period,'end',g.period_end,
          'clicks',g.data#>'{values,search_clicks}','impressions',g.data#>'{values,search_impressions}') as point
          from public.gsc_performance_imports g
          where g.client_id=s.client_id and lower(g.property)='sc-domain:'||h.host
          and g.data->>'aggregation'='byProperty' and g.data->>'search_type'='web'
          and g.period_end between g.period and (now() at time zone 'America/Chicago')::date
          and extract(day from g.period)=1
          and g.period >= date_trunc('month', now() at time zone 'America/Chicago')::date - interval '3 months'
          order by g.period,g.period_end,g.created_at desc
        ) r),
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
          order by g.period_end desc,g.created_at desc limit 1)
      ) order by h.host)
      from (
        select distinct regexp_replace(lower(split_part(src.site_url,'/',3)),'^www[.]','') host
        from public.inquiry_sources src where src.client_id=s.client_id and src.enabled
          and src.site_url ~ '^https://[a-zA-Z0-9.-]+(/|$)'
      ) h
    ),'[]'::jsonb),
    'channels',(select x.channels from connect_private.approved_channels x where x.client_id=s.client_id)
  ) end as connect_marketing
from connect_private.workspace_scope s;
revoke all on connect_private.workspace_data from public,anon,authenticated;

