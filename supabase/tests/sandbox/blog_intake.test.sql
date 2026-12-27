-- Isolated replay only. Fictional, authorized and unprivileged sessions.
\set ON_ERROR_STOP 1
\c - supabase_admin
begin;
set local session_replication_role=replica;
insert into clients(id,name,status,service_scope,website_url) values(md5('intake')::uuid,'Test builders','active','full','https://fixtures.example.test');
insert into client_authority_packages(client_id,source,source_ref) values(md5('intake')::uuid,'owner_directive','fixture');
insert into sites(id,client_id,url) values(md5('intake site')::uuid,md5('intake')::uuid,'https://fixtures.example.test');
insert into services(id,client_id,name,status,page_url,primary_keyword_id)
values(md5('intake service')::uuid,md5('intake')::uuid,'Kitchen design','approved','https://fixtures.example.test/kitchens',md5('intake kw')::uuid);
insert into keywords(id,client_id,keyword,intent,service_id,is_active,target_url)
values(md5('intake kw')::uuid,md5('intake')::uuid,'kitchen design','commercial',md5('intake service')::uuid,true,'https://fixtures.example.test/kitchens');
insert into page_groups(client_id,name,page_type,target_url,primary_keyword_id,status,supporting_keyword_ids)
values(md5('intake')::uuid,'Kitchen','service','https://fixtures.example.test/kitchens',md5('intake kw')::uuid,'approved','{}');
insert into owner_page_checks(client_id,requested_url,url_norm,final_url,http_status,verdict,method,source_ref)
values(md5('intake')::uuid,'https://fixtures.example.test/kitchens',core_norm_url('https://fixtures.example.test/kitchens'),'https://fixtures.example.test/kitchens',200,'live','http','fixture');
insert into core_keyword_lists(client_id,version,keyword_ids,status,source_ref,approved_by,approved_at)
select md5('intake')::uuid,1,array[md5('intake kw')::uuid],'approved','fixture',id,now() from team_members where auth_user_id='00000000-0000-4000-a000-000000000001';
set local session_replication_role=origin;
insert into blog_intake.items(batch,ref,client_id,site_id,payload)
select 'FIXTURE', 'B00'||i,md5('intake')::uuid,md5('intake site')::uuid,
jsonb_build_object('title','Kitchen ideas','slug','kitchen-ideas','site','https://fixtures.example.test',
'keyword_id',case when i<>2 then md5('intake kw')::uuid end,'kw','kitchen design','intent','commercial',
'cta',jsonb_build_object('url','https://fixtures.example.test/kitchens'),'service','https://fixtures.example.test/kitchens',
'inlinks',jsonb_build_array('https://fixtures.example.test/kitchens'),'body',repeat('ideas ',810),'tldr','Try this kitchen layout.',
'meta_title','Kitchen ideas','meta_description',repeat('Kitchen ',12),'outline','[]'::jsonb,'links','[]'::jsonb) from generate_series(1,3)i;
commit;
\c - authenticator
set role authenticated;
set request.jwt.claims='{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000011"}';
do $$ begin
  perform blog_draft_intake('FIXTURE',true); raise exception 'Non-team access';
exception when insufficient_privilege then null; end $$;
set request.jwt.claims='{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}';
do $$ declare r jsonb; begin
  r:=blog_draft_intake('FIXTURE',false);
  if r#>>'{0,problem}' is not null or r#>>'{0,draft}' is not null then raise exception 'Preview failed %',r#>>'{0,problem}'; end if;
  r:=blog_draft_intake('FIXTURE',true);
  if r#>>'{0,draft}' is null or r#>>'{1,problem}' is null or r#>>'{2,problem}' is null
    then raise exception 'Import failed %',r; end if;
  if (blog_draft_intake('FIXTURE',true)#>>'{0,draft}') is distinct from (r#>>'{0,draft}') then raise exception 'Retry changed draft'; end if;
  if (select count(*) from content_drafts where client_id=md5('intake')::uuid and status='draft'
    and approved_hash is null and plan_item_id is null and version=1 and word_count=810) <>1
    or exists(select from content_posts where client_id=md5('intake')::uuid)
    or exists(select from tasks where client_id=md5('intake')::uuid)
    or exists(select from blog_publications where client_id=md5('intake')::uuid)
    then raise exception 'Unexpected delivery or draft'; end if;
end $$;
