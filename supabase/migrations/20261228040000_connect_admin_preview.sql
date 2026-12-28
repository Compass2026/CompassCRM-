-- Use one set of projections for both readers. A preview is never a portal
-- session. It requires an admin and a live, linked Connect enrollment.
create view connect_private.workspace_scope with (security_barrier=true) as
select s.client_id,s.portal_enabled,s.workspace_enabled, false as preview,
  s.workspace_enabled and exists (
    select 1 from public.connect_pilot_access a
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where a.client_id=s.client_id and u.auth_user_id=(select auth.uid())
      and u.is_active and u.access_scope='leads_only'
  ) as pilot
from public.crm_lite_settings s
where s.enabled and s.portal_enabled and s.client_id=(select public.portal_client_id())
union all
select s.client_id,s.portal_enabled,s.workspace_enabled,true,true
from public.crm_lite_settings s
where s.enabled and s.portal_enabled and s.workspace_enabled
  and exists (select 1 from public.team_members t where t.auth_user_id=(select auth.uid()) and t.role='admin')
  and exists (
    select 1 from public.connect_pilot_access a
    join public.portal_users u on u.id=a.portal_user_id and u.client_id=a.client_id
    where a.client_id=s.client_id and u.auth_user_id is not null
      and u.is_active and u.access_scope='leads_only'
  );
revoke all on connect_private.workspace_scope from public,anon,authenticated;

create or replace view connect_private.approved_channels with (security_barrier=true) as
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
where exists (select 1 from connect_private.workspace_scope w where w.client_id=s.client_id and w.pilot);

create view connect_private.workspace_data with (security_barrier=true) as
select s.preview, s.client_id, s.portal_enabled, s.workspace_enabled,
  case when s.pilot then coalesce((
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
  case when s.pilot then jsonb_build_object(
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
from connect_private.workspace_scope s;
revoke all on connect_private.workspace_data from public,anon,authenticated;

create view connect_private.lead_data with (security_barrier=true) as
select s.preview,i.id,i.client_id,i.name,i.email,i.phone,i.phone_e164,i.location,i.service_type,
  i.budget,i.message,i.page_url,i.submitted_at,i.received_at,i.status,i.status_changed_at,
  case when s.pilot then (
    select jsonb_build_object('revision',f.revision,'action',f.action,'due',f.due_on,'task',f.task)
    from public.connect_followups f where f.inquiry_id=i.id and f.client_id=i.client_id
    order by f.revision desc limit 1
  ) end as connect_followup,
  case when s.pilot then coalesce((
    select jsonb_agg(jsonb_build_object('at',h.at,'label',h.label,'detail',h.detail) order by h.at desc,h.label)
    from (
      select f.created_at as at, 'Follow-up ' || f.action as label,
        f.task || ' · ' || to_char(f.due_on,'Mon FMDD, YYYY') as detail
      from public.connect_followups f where f.client_id=i.client_id and f.inquiry_id=i.id
      union all
      select x.created_at, 'Sales · ' || case x.stage when 'estimate' then 'Estimate sent' else initcap(x.stage) end,
        concat_ws(' · ', 'Revision ' || x.revision,
          case when x.estimate_cents is not null then 'Estimate $' || (x.estimate_cents/100.0)::numeric(12,2) end,
          case when x.agreed_cents is not null then 'Booked $' || (x.agreed_cents/100.0)::numeric(12,2) end,
          x.loss_reason,to_char(x.outcome_on,'Mon FMDD, YYYY'))
      from public.connect_sales x where x.client_id=i.client_id and x.inquiry_id=i.id
      union all
      select r.created_at,'Source review',
        concat_ws(' · ',initcap(r.kind),replace(r.source,'_',' '),r.evidence,'Revision '||r.revision)
      from connect_private.source_reviews r where r.client_id=i.client_id and r.inquiry_id=i.id
    ) h
  ),'[]'::jsonb) end as connect_activity,
  case when s.pilot then (
    -- A subsequent status change by the agency invalidates the old outcome.
    -- Keep its revision for the next save and its history for corrections.
    select jsonb_build_object('revision',x.revision) ||
      case when x.status_at is not distinct from i.status_changed_at
        and i.status=case when x.stage in ('won','lost') then 'closed' when x.stage='estimate' then 'contacted' else x.stage end
      then jsonb_build_object('stage',x.stage,'estimate',x.estimate_cents,'agreed',x.agreed_cents,
        'reason',x.loss_reason,'outcome',x.outcome_on) else '{}'::jsonb end
    from public.connect_sales x where x.client_id=i.client_id and x.inquiry_id=i.id
    order by x.revision desc limit 1
  ) end as connect_sale,
  case when s.pilot then jsonb_build_object(
    'route',case s0.kind when 'phone_call' then 'Phone call' when 'website_form' then 'Website form' else 'Other' end,
    'revision',coalesce(r.revision,0),'kind',coalesce(r.kind,'unreviewed'),'primary',r.primary_id,
    'source',coalesce(r.source,'auto'),'evidence',coalesce(r.evidence,'auto'),
    'mapped',case when s0.kind='phone_call' then (
      select jsonb_agg(distinct m.source) from public.client_voice_calls c join connect_private.source_numbers m
        on m.client_id=c.client_id and m.destination=c.to_number and c.created_at>=m.starts_at
          and (m.ends_at is null or c.created_at<m.ends_at)
      where c.client_id=i.client_id and c.inquiry_id=i.id and c.direction='inbound'
    ) end
  ) end as connect_source
from public.inquiries i
left join public.inquiry_sources s0 on i.source_id=s0.id and s0.client_id=i.client_id
left join connect_private.latest_review r on r.inquiry_id=i.id and r.client_id=i.client_id
join connect_private.workspace_scope s on s.client_id=i.client_id;
revoke all on connect_private.lead_data from public,anon,authenticated;

create or replace view public.portal_crm_lite with (security_invoker=false,security_barrier=true) as
select client_id,portal_enabled,workspace_enabled,connect_articles,connect_marketing
from connect_private.workspace_data
where not preview and client_id=(select public.portal_client_id());
revoke all on public.portal_crm_lite from public,anon,authenticated;
grant select on public.portal_crm_lite to authenticated;

create or replace view public.team_connect_crm_lite with (security_invoker=false,security_barrier=true) as
select client_id,portal_enabled,workspace_enabled,connect_articles,connect_marketing
from connect_private.workspace_data
where preview;
revoke all on public.team_connect_crm_lite from public,anon,authenticated;
grant select on public.team_connect_crm_lite to authenticated;

create or replace view public.portal_inquiries with (security_invoker=false,security_barrier=true) as
select id,client_id,name,email,phone,phone_e164,location,service_type,budget,message,
  page_url,submitted_at,received_at,status,status_changed_at,
  connect_followup,connect_activity,connect_sale,connect_source
from connect_private.lead_data
where not preview and client_id=(select public.portal_client_id());
revoke all on public.portal_inquiries from public,anon,authenticated;
grant select on public.portal_inquiries to authenticated;

create or replace view public.team_connect_inquiries with (security_invoker=false,security_barrier=true) as
select id,client_id,name,email,phone,phone_e164,location,service_type,budget,message,
  page_url,submitted_at,received_at,status,status_changed_at,
  connect_followup,connect_activity,connect_sale,connect_source
from connect_private.lead_data
where preview;
revoke all on public.team_connect_inquiries from public,anon,authenticated;
grant select on public.team_connect_inquiries to authenticated;

notify pgrst, 'reload schema';
