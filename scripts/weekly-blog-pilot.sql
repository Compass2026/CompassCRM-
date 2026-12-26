-- Read only. Apply the routine payload's client scope before claiming any row.
with pilot as (
  select c.id,c.name from clients c
  where c.status in ('active','launching') and
    lower(regexp_replace(split_part(c.website_url,'/',3),'^www\.','','i'))
    in ('gingerhuffinteriors.com','bhgsafety.com')
)
select c.name,c.id as client_id,t.id as task_id,t.due_date,i.id as plan_item_id,
       i.brand_workspace_id,w.name as brand,s.url,s.content_paths,s.controlled_by_compass
from pilot c
join tasks t on t.client_id=c.id and t.key='blog_post' and t.owner='CLAUDE'
join content_plan_items i on i.client_id=c.id and
     substring(t.notes from 'plan_item:([0-9a-f-]{36})')=i.id::text
left join client_brand_workspaces w on w.id=i.brand_workspace_id and w.client_id=c.id
join sites s on s.client_id=c.id and s.controlled_by_compass and
  ((w.id is not null and w.status='approved' and w.blog_site_id=s.id)
   or (i.brand_workspace_id is null and not exists (select 1 from client_brand_workspaces ww where ww.client_id=c.id)
       and lower(split_part(s.url,'/',3)) in ('gingerhuffinteriors.com','www.gingerhuffinteriors.com')))
where t.status in ('open','in_progress') and i.deliverable='blog' and i.standard_key='blog_posts'
  and t.due_date=i.planned_date and i.planned_date between delivery_week_start(delivery_today()) and delivery_week_start(delivery_today())+13
  and i.hold is null and i.retired_at is null and i.not_delivered_at is null and i.content_post_id is null
  and exists (select 1 from core_keyword_lists k where k.client_id=c.id and k.status='approved'
              and k.brand_workspace_id is not distinct from i.brand_workspace_id)
  and not exists (select 1 from content_drafts d where (d.plan_item_id=i.id or d.source_task_id=t.id)
                  and (d.status<>'requested' or d.source_task_id is distinct from t.id))
order by i.planned_date,c.name,w.name,t.id;
