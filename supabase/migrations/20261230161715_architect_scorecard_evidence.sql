-- Review-only. Generate a migration version with Supabase CLI before release.
-- Add only an agency-sales audit attribute; zero existing record rewrites.
-- Existing admin-only RLS and actor/history triggers continue to apply.
create function public.compass_architect_cadence_valid(value jsonb, audit_on date) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record; datum jsonb; first_start date; first_end date; start_at date; end_at date; n numeric;
begin
  if value is null or jsonb_typeof(value) <> 'object' then return false; end if;
  if value = '{}'::jsonb then return true; end if;
  if audit_on is null or not (value - 'social' - 'blog' - 'gbp' - 'pages' = '{}'::jsonb) then return false; end if;
  for item in select * from jsonb_each(value) loop
    datum := item.value;
    if jsonb_typeof(datum) <> 'object' then return false; end if;
    if not (datum ?& array['count','start','end','source','complete'])
      or not (datum - 'count' - 'start' - 'end' - 'source' - 'complete' = '{}'::jsonb)
      or jsonb_typeof(datum->'count') <> 'number'
      or jsonb_typeof(datum->'start') <> 'string'
      or jsonb_typeof(datum->'end') <> 'string'
      or jsonb_typeof(datum->'source') <> 'string'
      or datum->'complete' <> 'true'::jsonb
      or datum->>'start' !~ '^\d{4}-\d{2}-\d{2}$' or datum->>'end' !~ '^\d{4}-\d{2}-\d{2}$'
      or length(datum->>'source') > 2048
      or datum->>'source' !~ '^https?://[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z0-9.-]+([/?#][^[:space:]]*)?$'
    then return false; end if;
    start_at := (datum->>'start')::date; end_at := (datum->>'end')::date;
    n := (datum->>'count')::numeric;
    if n<0 or n>9007199254740991 or n<>trunc(n) or end_at-start_at<>27 or end_at>=audit_on then return false; end if;
    if first_start is null then first_start:=start_at; first_end:=end_at;
    elsif start_at<>first_start or end_at<>first_end then return false; end if;
  end loop;
  return true;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then return false;
end $$;
revoke all on function public.compass_architect_cadence_valid(jsonb,date) from public, anon, authenticated, service_role;
-- CHECK evaluation uses the caller's permissions; authenticated admin role
-- via existing RLS may execute this validation-only routine; it reads no table.
grant execute on function public.compass_architect_cadence_valid(jsonb,date) to authenticated;
alter table public.compass_sales_prospects
  add column architect_cadence jsonb not null default '{}'::jsonb,
  add constraint compass_architect_cadence_valid_check
    check (public.compass_architect_cadence_valid(architect_cadence,architect_date)
      and (architect_status <> 'not_started' or architect_cadence = '{}'::jsonb));
grant insert (architect_cadence) on public.compass_sales_prospects to authenticated;
grant update (architect_cadence) on public.compass_sales_prospects to authenticated;
-- Existing append trigger snapshots the whole row; a cadence-only update is
-- recorded as prospect_update, with required change note and revision.
-- Existing app before migration must not send the field. Old app writes omit
-- it and preserve previously recorded counts. Backout code first, retain data.

create function public.compass_architect_website_valid(value jsonb,audit_on date) returns boolean
language plpgsql immutable set search_path='' as $$
declare item record; vals jsonb; n numeric;
begin
  if value is null then return true; end if;
  if jsonb_typeof(value)<>'object' or audit_on is null then return false; end if;
  if not (value ?& array['asOf','source','scope','scores'])
    or value - 'asOf' - 'source' - 'scope' - 'scores' <> '{}'::jsonb
    or jsonb_typeof(value->'asOf')<>'string'
    or jsonb_typeof(value->'source')<>'string'
    or jsonb_typeof(value->'scope')<>'string'
    or value->>'asOf' !~ '^\d{4}-\d{2}-\d{2}$'
    or (value->>'asOf')::date>audit_on
    or char_length(btrim(value->>'scope')) not between 1 and 1000
    or char_length(value->>'source')>2048
    or value->>'source' !~ '^https?://[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z0-9.-]+([/?#][^[:space:]]*)?$'
    then return false; end if;
  vals:=value->'scores';
  if jsonb_typeof(vals)<>'object' then return false; end if;
  if not vals ?& array['clarity','visual','navigation','services','localProof','trust','metadata','semantics','conversion','freshness']
    or vals - 'clarity' - 'visual' - 'navigation' - 'services' - 'localProof' - 'trust' - 'metadata' - 'semantics' - 'conversion' - 'freshness' <> '{}'::jsonb
    then return false; end if;
  for item in select * from jsonb_each(vals) loop
    if jsonb_typeof(item.value)<>'number' then return false; end if;
    n:=(item.value::text)::numeric;
    if n<0 or n>10 or n<>trunc(n) then return false; end if;
  end loop;
  return true;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then return false;
end $$;
revoke all on function public.compass_architect_website_valid(jsonb,date) from public,anon,authenticated,service_role;
grant execute on function public.compass_architect_website_valid(jsonb,date) to authenticated;
alter table public.compass_sales_prospects
  add column architect_website_review jsonb,
  add constraint compass_architect_website_valid_check
  check (public.compass_architect_website_valid(architect_website_review,architect_date)
    and (architect_status<>'not_started' or architect_website_review is null));
grant insert (architect_website_review) on public.compass_sales_prospects to authenticated;
grant update (architect_website_review) on public.compass_sales_prospects to authenticated;
