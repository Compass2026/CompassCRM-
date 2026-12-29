-- Read-only fail-closed release gate. Exact approved production metadata captured 2026-12-29.
-- Never bypass a mismatch or substitute an auto-generated database push.
-- This script executes inside the same reviewed migration transaction as stage 01.
do $preflight$
declare v record; p record; actual text; constraint_text text;
begin
  if to_regnamespace('connect_baseline_private') is not null then
    raise exception 'connect migration candidate requires clean private schema';
  end if;
  for v in select * from (values
    ('public.communication_caller()','fa44a851a5b2b3e24f0d92cafd33310f','postgres=X/postgres','{"search_path=public, pg_catalog"}',true,'s','postgres'),
    ('public.communication_in_write()','75c3afc3876733d85e10dfc6c164e580','postgres=X/postgres','{"search_path=public, pg_catalog"}',false,'s','postgres'),
    ('public.contacts_guard()','e942ab82d18e309f1cedff2a6bc40ed3','postgres=X/postgres','{"search_path=public, pg_catalog"}',true,'v','postgres'),
    ('public.crm_caller()','439f4dbc29e85f6ba74ce7b525ddf189','postgres=X/postgres','{"search_path=public, pg_temp"}',true,'s','postgres'),
    ('public.crm_connect_followup(uuid,integer,text,date,text)','492c0135177b55b3b6a50fa1f55d7718','authenticated=X/postgres,postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',true,'v','postgres'),
    ('public.crm_connect_sale(uuid,integer,text,timestamp with time zone,text,bigint,bigint,text,date,boolean)','40400bafb848905290f4e7fde45f4363','authenticated=X/postgres,postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',true,'v','postgres'),
    ('public.crm_guard_function_only()','73792957de1da3c060679b714f006535','postgres=X/postgres','{"search_path=public, pg_temp"}',true,'v','postgres'),
    ('public.crm_in_write()','b823bbbb38f3dc87d58c93ebf1a9332b','postgres=X/postgres','{"search_path=public, pg_temp"}',false,'s','postgres'),
    ('public.crm_ingest_inquiry(jsonb)','cada04c4ca0097e44d39fd65170243a4','postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',true,'v','postgres'),
    ('public.crm_inquiry_source(text)','d20211fd6302840b04431c68aed28247','postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',true,'s','postgres'),
    ('public.crm_record_token_issued(uuid,uuid)','04a32a283a129c1f5301428ccf82e4eb','postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',true,'v','postgres'),
    ('public.crm_resolve_inquiry_contact(uuid,text,text,text)','4cc0b7626fb3f8a4741cf7749ddf34ec','postgres=X/postgres','{"search_path=public, pg_temp"}',true,'v','postgres'),
    ('public.inquiry_sources_guard()','8955d589380e3b444db1bc6f5a04eb9f','postgres=X/postgres','{"search_path=public, pg_temp"}',true,'v','postgres'),
    ('public.is_team()','fbf912412c0832d184378599d010ebdf','authenticated=X/postgres,postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',true,'s','postgres'),
    ('public.link_portal_user()','fcd25baa6cde194775279021569996d6','postgres=X/postgres,service_role=X/postgres','{search_path=public}',true,'v','postgres'),
    ('public.link_team_member()','fcd25baa6cde194775279021569996d6','postgres=X/postgres,service_role=X/postgres','{search_path=public}',true,'v','postgres'),
    ('public.portal_client_id()','0a0d6d78c11083c66ba0ca461cfee05a','authenticated=X/postgres,postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',true,'s','postgres'),
    ('public.portal_user_not_team()','ae8c14bd8e9339f250895d146a01d89d','postgres=X/postgres,service_role=X/postgres','{search_path=public}',true,'v','postgres'),
    ('public.task_actor()','79a1eec4ad8c4dbe6a2db4ad7409c1d6','postgres=X/postgres,service_role=X/postgres','{search_path=public}',true,'s','postgres'),
    ('public.team_members_admin_guard()','d82f17650cbeaf5fb5766f2d6e91035b','postgres=X/postgres,service_role=X/postgres','{"search_path=public, pg_temp"}',false,'v','postgres')
  ) as x(signature,body_md5,sorted_acl,config,definer,volatility,owner) loop
    select md5(pr.prosrc) as body_md5,
      array_to_string(array(select a::text from unnest(pr.proacl) a order by a::text),',') as sorted_acl,
      pr.proconfig::text as config,pr.prosecdef as definer,pr.provolatile::text as volatility,pg_get_userbyid(pr.proowner) as owner
      into p from pg_proc pr where pr.oid=to_regprocedure(v.signature);
    if not found or (p.body_md5,p.sorted_acl,p.config,p.definer,p.volatility,p.owner)
      is distinct from (v.body_md5,v.sorted_acl,v.config,v.definer,v.volatility,v.owner) then
      raise exception 'connect production function/grant drift: %',v.signature;
    end if;
  end loop;
  for v in select * from (values
    ('public.connect_followups','connect_followups_actor_id_fkey','FOREIGN KEY (actor_id) REFERENCES portal_users(id) ON DELETE SET NULL'),
    ('public.connect_sales','connect_sales_actor_id_fkey','FOREIGN KEY (actor_id) REFERENCES portal_users(id) ON DELETE SET NULL'),
    ('public.contacts','contacts_source_check','CHECK ((source = ANY (ARRAY[''manual''::text, ''inbound_sms''::text, ''import''::text, ''web_form''::text])))'),
    ('public.inquiry_events','inquiry_events_actor_kind_check','CHECK ((actor_kind = ANY (ARRAY[''team''::text, ''portal''::text, ''website''::text, ''system''::text])))'),
    ('public.inquiry_notes','inquiry_notes_author_kind_check','CHECK ((author_kind = ANY (ARRAY[''team''::text, ''portal''::text])))'),
    ('public.inquiry_sources','inquiry_sources_kind_check','CHECK ((kind = ANY (ARRAY[''website_form''::text, ''phone_call''::text])))'),
    ('public.inquiry_sources','inquiry_sources_secret_name_check','CHECK ((secret_name ~ ''^CRM_INTAKE_[A-Z0-9_]{3,80}$''::text))')
  ) as x(relation,constraint_name,definition) loop
    select pg_get_constraintdef(c.oid) into constraint_text from pg_constraint c
      where c.conrelid=to_regclass(v.relation) and c.conname=v.constraint_name;
    if not found or constraint_text is distinct from v.definition then
      raise exception 'connect production constraint drift: %',v.constraint_name;
    end if;
  end loop;
  if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='inquiry_sources' and column_name='secret_name' and is_nullable='NO')
    or exists(select 1 from information_schema.columns where table_schema='public' and table_name in('connect_sales','connect_followups') and column_name='actor_id' and is_nullable='NO') then
    raise exception 'connect production actor/source nullability drift';
  end if;
  if not exists(select 1 from pg_trigger where tgrelid='public.contacts'::regclass and tgname='contacts_guard' and tgenabled='O')
    or not exists(select 1 from pg_trigger where tgrelid='public.inquiries'::regclass and tgname='inquiries_guard' and tgenabled='O') then
    raise exception 'connect production trigger drift';
  end if;
end
$preflight$;
