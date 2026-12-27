-- Run after blog_intake.test.sql in the disposable database only.
\set ON_ERROR_STOP 1
\c - supabase_admin
begin;
set local session_replication_role=replica;
insert into client_brand_workspaces(id,client_id,slug,name,website_url,phone,service_ids,blog_site_id,status,approved_at,approved_by)
select md5('fixture space')::uuid,md5('intake')::uuid,'kitchens','Kitchen Studio','https://fixtures.example.test','1234567890',
array[md5('intake service')::uuid],md5('intake site')::uuid,'approved',now(),id from team_members where auth_user_id='00000000-0000-4000-a000-000000000001';
update content_drafts set brief=jsonb_set(brief,'{gate}',jsonb_build_object('brand_workspace_id',md5('fixture space')::uuid,'brand_workspace_version',1))
 where client_id=md5('intake')::uuid;
insert into brand_assets(id,client_id,kind,label,source,storage_path,mime_type,width,height,size_bytes,content_hash,content_hashed_at,content_measurement,notes)
select md5('fixture header')::uuid,client_id,'social_post','Kitchen','upload','fixture/graphic.webp','image/webp',900,600,12345,repeat('a',64),now(),'{}',
'Draft '||id||' / original '||repeat('b',64) from content_drafts where client_id=md5('intake')::uuid;
set local session_replication_role=origin;
insert into blog_media.assignments(draft_id,client_id,workspace_id,workspace_version,site_id,service_id,draft_version,review_hash,file_hash,original_hash,origin,alt,authority)
select id,client_id,md5('fixture space')::uuid,1,md5('intake site')::uuid,service_id,version+1,content_draft_review_hash(d),repeat('a',64),repeat('b',64),'illustration','Cabinets','Fixture owner'
from content_drafts d where client_id=md5('intake')::uuid;
commit;
\c - authenticator
set role authenticated;
set request.jwt.claims='{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000011"}';
do $$ begin
 if exists(select from blog_media.assignments) or has_table_privilege(current_user,'blog_media.assignments','INSERT') then raise exception 'Unexpected privilege'; end if;
end $$;
set request.jwt.claims='{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}';
do $$ begin
 update content_drafts set hero_asset_id=md5('fixture header')::uuid,hero_alt='Cabinets' where client_id=md5('intake')::uuid;
 raise exception 'Stale version not refused';
exception when check_violation then null; end $$;
\c - supabase_admin
update blog_media.assignments set draft_version=1 where client_id=md5('intake')::uuid;
\c - authenticator
set role authenticated;
set request.jwt.claims='{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}';
do $$ declare d content_drafts; begin
 select * into strict d from content_drafts where client_id=md5('intake')::uuid;
 if not blog_header_pending(d.id,d.client_id,1,md5('fixture space')::uuid,repeat('a',64),repeat('b',64),'illustration','Cabinets') or
  blog_header_pending(d.id,d.client_id,1,md5('other space')::uuid,repeat('a',64),repeat('b',64),'illustration','Cabinets')
 then raise exception 'Wrong workspace result'; end if;
 begin
  update content_drafts set hero_asset_id=md5('fixture header')::uuid,hero_alt='Wrong' where id=d.id;
  raise exception 'Wrong description not refused';
 exception when check_violation then null; end;
 update content_drafts set hero_asset_id=md5('fixture header')::uuid,hero_alt='Cabinets' where id=d.id returning * into strict d;
 if d.version<>2 or d.status <> 'draft' or d.approved_version is not null or d.plan_item_id is not null or d.final_content_post_id is not null
 or not exists(select from blog_media.assignments where asset_id=d.hero_asset_id and assigned_by is not null)
 or cardinality(content_draft_hero_problems(d.client_id,d.service_id,d.hero_asset_id,d.hero_alt))<>0
 or cardinality(content_draft_hero_problems(d.client_id,md5('other service')::uuid,d.hero_asset_id,d.hero_alt))=0
 or not exists(select from client_brand_workspaces where id=md5('fixture space')::uuid and version=1 and status='approved' and cardinality(asset_ids)=0)
 then raise exception 'Assignment failed'; end if;
end $$;
\c - supabase_admin
update blog_media.assignments set revoked_at=now() where client_id=md5('intake')::uuid;
do $$ begin
 if exists(select from content_drafts d where client_id=md5('intake')::uuid and cardinality(content_draft_hero_problems(d.client_id,d.service_id,d.hero_asset_id,d.hero_alt))=0)
 then raise exception 'Revocation ignored';end if;
end $$;
