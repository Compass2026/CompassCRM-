-- Full-replay-only fixture, never a migration. Patch exact current function
-- predicates in the throwaway DB; fail closed if the replayed contract changes.
do $$
declare old_def text; new_def text;
begin
  select pg_get_functiondef('public.crm_ingest_inquiry(jsonb)'::regprocedure) into old_def;
  new_def := replace(old_def,'where s.id = v_source;','where s.id = v_source and s.kind <> ''manual'';');
  if new_def=old_def then raise exception 'manual ingress rehearsal: source lookup changed'; end if;
  execute new_def;
  select pg_get_functiondef('public.crm_inquiry_source(text)'::regprocedure) into old_def;
  new_def := replace(old_def,'where s.source_key = p_key)','where s.source_key = p_key and s.kind <> ''manual'')');
  if new_def=old_def then raise exception 'manual ingress rehearsal: public source lookup changed'; end if;
  execute new_def;
  select pg_get_functiondef('public.crm_record_token_issued(uuid,uuid)'::regprocedure) into old_def;
  new_def := replace(old_def,'where id = p_source','where id = p_source and kind <> ''manual''');
  if new_def=old_def then raise exception 'manual ingress rehearsal: token issue lookup changed'; end if;
  execute new_def;
end $$;

-- Preserve existing Central BHG date bounds when no prepared configuration
-- exists; local rehearsal verifies a Pacific tenant's earlier calendar day.
do $$
declare old_def text; new_def text;
begin
  select pg_get_functiondef('public.crm_connect_sale(uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean)'::regprocedure) into old_def;
  new_def := replace(old_def,'at time zone ''America/Chicago''',
    'at time zone coalesce((select b.time_zone from connect_baseline_private.baseline_settings b where b.client_id=lead.client_id),''America/Chicago'')');
  if new_def=old_def then raise exception 'business date rehearsal: sale date bound changed'; end if;
  execute new_def;
end $$;
