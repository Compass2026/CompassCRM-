-- Page-scoped reporting only. Never enqueue a CRM post or edit an approval.
create table connect_private.facebook_pages (
  page_id text primary key check (page_id ~ '^[0-9]{5,25}$'),
  client_id uuid not null references public.clients on delete cascade,
  label text not null check (length(label) between 1 and 90),
  account_id text unique check (account_id ~ '^[a-f0-9]{24}$'),
  refreshed timestamptz,
  activity jsonb not null default '[]' check(jsonb_typeof(activity)='array')
);
alter table connect_private.facebook_pages enable row level security;
revoke all on connect_private.facebook_pages from public,anon,authenticated;

create function public.connect_fb_targets() returns table (page_id text,account_id text)
language sql stable security definer set search_path='' as $$
  select f.page_id,f.account_id from connect_private.facebook_pages f
  join public.crm_lite_settings c on c.client_id=f.client_id
  where c.enabled and c.workspace_enabled and c.portal_enabled and f.account_id is not null
    and exists(select 1 from public.connect_pilot_access a where a.client_id=f.client_id)
$$;
revoke all on function public.connect_fb_targets() from public,anon,authenticated;
grant execute on function public.connect_fb_targets() to service_role;

create function public.connect_fb_commit(p_page text,p_account text,p_start timestamptz,p_rows jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare safe jsonb;
begin
  if p_start is null or p_start not between now()-interval '10 minutes' and now()+interval '1 minute'
    or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>2000 then return false; end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'state',r.state,'at',r.at,'url',r.url,'format',r.format,
    'excerpt',case when r.state='published' then left(r.excerpt,180) end
  )) order by r.at desc),'[]') into safe
  from jsonb_to_recordset(p_rows) r(state text,at timestamptz,url text,format text,excerpt text)
  where r.format in ('Photo','Reel','Video','Post') and (
    (r.state='published' and r.at<=now() and r.url ~ ('^https://www[.]facebook[.]com/'||p_page||'_[0-9]+$'))
    or (r.state='scheduled' and r.at>now() and r.url is null));
  if jsonb_array_length(safe)<>jsonb_array_length(p_rows) then return false; end if;
  update connect_private.facebook_pages set activity=safe,refreshed=p_start
    where page_id=p_page and account_id=p_account and (refreshed is null or refreshed<p_start)
      and exists(select 1 from public.connect_fb_targets() t where t.page_id=p_page and t.account_id=p_account);
  return found;
end $$;
revoke all on function public.connect_fb_commit(text,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.connect_fb_commit(text,text,timestamptz,jsonb) to service_role;

-- Retain the original CRM feed for other channels and clients.
alter view connect_private.approved_channels rename to crm_channels;
create view connect_private.approved_channels with(security_barrier=true) as
select c.client_id,
  case when exists(select 1 from connect_private.facebook_pages f where f.client_id=c.client_id) then
    (select jsonb_agg(ch) from (
      select jsonb_build_object('platform','facebook','name',f.label,'page',f.page_id,
        'synced',f.refreshed,
        'state',case when f.account_id is null then 'missing'
          when f.refreshed>=now()-interval '2 hours' then 'enabled' else 'check' end,
        'posts',coalesce((select jsonb_agg(x) from jsonb_array_elements(f.activity) x
          where x->>'state'='published' or (f.refreshed>=now()-interval '2 hours' and (x->>'at')::timestamptz>now())),'[]')) ch
      from connect_private.facebook_pages f where f.client_id=c.client_id
      union all
      select item from jsonb_array_elements(c.channels) item where item->>'platform'<>'facebook'
    ) pages)
  else c.channels end as channels
from connect_private.crm_channels c;
revoke all on connect_private.approved_channels from public,anon,authenticated;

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

