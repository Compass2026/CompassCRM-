-- An additional brand assignment for one blog only. No workspace updates.
-- The operator prepares the exact version, file and source in a private
-- schema. No application role can create or modify this authorization.
create schema blog_media;
revoke all on schema blog_media from public, anon, authenticated, service_role;
grant usage on schema blog_media to authenticated, service_role;
create table blog_media.assignments(
  draft_id uuid primary key,
  client_id uuid not null,
  workspace_id uuid not null,
  workspace_version int not null,
  site_id uuid not null,
  service_id uuid not null,
  draft_version int not null,
  review_hash text not null,
  file_hash text not null unique check(file_hash ~ '^[a-f0-9]{64}$'),
  original_hash text not null unique check(original_hash ~ '^[a-f0-9]{64}$'),
  origin text not null check(origin in ('illustration','client_photo','client_video')),
  alt text not null check(length(btrim(alt)) between 1 and 250),
  authority text not null check(length(btrim(authority))>0),
  prepared_at timestamptz not null default now(),
  asset_id uuid unique,
  assigned_by uuid,
  assigned_at timestamptz,
  revoked_at timestamptz,
  check(num_nonnulls(asset_id, assigned_by, assigned_at) in (0,3))
);
alter table blog_media.assignments enable row level security;
revoke all on blog_media.assignments from public, anon, authenticated, service_role;
grant select on blog_media.assignments to authenticated, service_role;
create policy team_read on blog_media.assignments for select to authenticated using ((select public.is_team()));
create policy worker_read on blog_media.assignments for select to service_role using (current_user='service_role');

-- Read-only preflight for the admin form, before storing a file.
create function public.blog_header_pending(p_draft uuid,p_client uuid,p_version int,
  p_workspace uuid,p_file text,p_original text,p_origin text,p_alt text)
returns boolean language sql stable security invoker set search_path=pg_catalog,public,pg_temp as $$
 select is_team_admin() is true and auth.uid() is not null and exists(
   select 1 from blog_media.assignments r
   join client_brand_workspaces w on w.id=r.workspace_id and w.client_id=r.client_id
     and r.service_id=any(w.service_ids) and w.blog_site_id=r.site_id and w.status='approved' and w.version=r.workspace_version
   join content_drafts d on d.id=r.draft_id and d.client_id=r.client_id and d.service_id=r.service_id
     and d.version=r.draft_version and d.status='draft' and d.deliverable='blog' and d.hero_asset_id is null
     and d.brief->'gate'->>'brand_workspace_id'=w.id::text and d.brief->'gate'->>'brand_workspace_version'=w.version::text
   where r.draft_id=p_draft and r.client_id=p_client and r.draft_version=p_version and r.workspace_id=p_workspace
     and r.file_hash=p_file and r.original_hash=p_original and r.origin=p_origin and r.alt=p_alt
     and r.asset_id is null and r.revoked_at is null)
$$;
revoke all on function public.blog_header_pending(uuid,uuid,int,uuid,text,text,text,text) from public,anon,service_role;
grant execute on function public.blog_header_pending(uuid,uuid,int,uuid,text,text,text,text) to authenticated;

-- The ordinary editor's conditional update is the only write. Bind in the
-- same transaction, before the standard hero guard checks this assignment.
create function blog_media.bind_header() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare r blog_media.assignments; a brand_assets; w client_brand_workspaces;
begin
  select * into a from brand_assets where id=new.hero_asset_id and client_id=new.client_id;
  select * into r from blog_media.assignments where file_hash=a.content_hash for update;
  if not found then return new; end if;
  if not (post_caller_is_human() is true and is_team_admin() is true) then
    raise exception 'Header assignment requires a signed-in administrator' using errcode='42501';
  end if;
  select * into w from client_brand_workspaces where id=r.workspace_id and client_id=r.client_id for share;
  if r.revoked_at is not null or r.asset_id is not null or w.id is null or w.status<>'approved'
     or (w.version,w.blog_site_id) is distinct from (r.workspace_version,r.site_id)
     or (r.service_id=any(w.service_ids)) is not true
     or (new.id,new.client_id,new.service_id,new.hero_alt) is distinct from (r.draft_id,r.client_id,r.service_id,r.alt)
     or (new.brief->'gate'->>'brand_workspace_id',new.brief->'gate'->>'brand_workspace_version')
        is distinct from (w.id::text,w.version::text)
     or (old.version,content_draft_review_hash(old)) is distinct from (r.draft_version,r.review_hash)
     or old.status<>'draft' or new.status<>'draft' or old.hero_asset_id is not null
     or new.deliverable<>'blog' or new.approved_version is not null or new.approved_hash is not null
     or new.final_content_post_id is not null or new.superseded_by is not null
     or (to_jsonb(new)-array['hero_asset_id','hero_alt','version','updated_at','updated_by']) is distinct from
        (to_jsonb(old)-array['hero_asset_id','hero_alt','version','updated_at','updated_by'])
     or a.source::text<>'upload' or a.creative_use='excluded'
     or (case when r.origin='illustration' then a.kind::text='social_post'
          else a.kind::text='photo' and a.creative_use<>'excluded' end) is not true
     or position(('Draft '||r.draft_id||' / original '||r.original_hash) in coalesce(a.notes,''))=0
     or exists(select from content_drafts other join brand_assets b on b.id=other.hero_asset_id
         where b.content_hash in (r.original_hash,r.file_hash))
     or exists(select from blog_publications p where p.draft_id=new.id)
     or exists(select from tasks t where t.id in (new.source_task_id,new.request_task_id) and t.claimed_by ilike '%tyson%')
     or exists(select from content_plan_items i where i.id=new.plan_item_id and
         (i.hold is not null or i.retired_at is not null or i.not_delivered_at is not null or i.output_url is not null or i.content_post_id is not null))
     then raise exception 'Mismatched or stale blog header assignment' using errcode='23514';
  end if;
  update blog_media.assignments set asset_id=a.id,assigned_by=task_actor(),assigned_at=now() where draft_id=new.id;
  return new;
end $$;
revoke all on function blog_media.bind_header() from public,anon,authenticated,service_role;
create trigger content_drafts_hero_assignment before update of hero_asset_id on public.content_drafts
  for each row when(new.hero_asset_id is not null and new.hero_asset_id is distinct from old.hero_asset_id)
  execute function blog_media.bind_header();

-- Keep the existing file and workspace checks. An assigned blog asset
-- also carries its own version, site, service, hash and revocation checks.
create or replace function content_draft_hero_problems(p_client uuid, p_service uuid, p_asset uuid, p_alt text) returns text[]
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare a brand_assets; v text[] := '{}';
begin
  if p_asset is null then return v; end if;
  select * into a from brand_assets where id = p_asset;
  if a.id is null or a.client_id <> p_client then
    return array['The hero image must be one of this client''s brand assets.'];
  end if;
  if a.kind::text not in ('photo', 'social_post') then v := v || 'The hero image must be a photo or a social graphic.'::text; end if;
  if a.storage_path is null or a.content_hash is null then v := v || 'The hero image must be a stored, hashed file.'::text; end if;
  if coalesce(a.mime_type, '') not in ('image/png', 'image/jpeg', 'image/webp') then
    v := v || 'The hero image must be a PNG, JPEG or WebP file.'::text;
  end if;
  if a.width is null or a.height is null or a.width < 1 or a.height < 1 then v := v || 'The hero image needs recorded dimensions.'::text; end if;
  if nullif(btrim(coalesce(p_alt, '')), '') is null then v := v || 'The hero image needs alt text.'::text; end if;
  if exists (select 1 from client_brand_workspaces where client_id = p_client)
     and not exists (select 1 from client_brand_workspaces b where b.client_id = p_client
                      and p_service = any(b.service_ids) and (p_asset = any(b.asset_ids)
                        or (b.status='approved' and exists (
                          select from blog_media.assignments r
                           where r.client_id=p_client and r.workspace_id=b.id and r.workspace_version=b.version
                             and r.service_id=p_service and r.site_id=b.blog_site_id and r.asset_id=p_asset
                             and r.revoked_at is null and r.file_hash=a.content_hash and r.alt=p_alt
                             and ((r.origin='illustration' and a.kind::text='social_post' and a.creative_use<>'excluded')
                               or (r.origin in ('client_photo','client_video') and a.kind::text='photo' and a.creative_use<>'excluded'))
                        )))) then
    v := v || 'The hero image is not assigned to this brand.'::text;
  end if;
  return v;
end $$;
