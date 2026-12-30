-- REVIEW ONLY: additive, no rows rewritten or seeded, no provider calls.
-- Generate an official migration version only after review. Existing admin-only
-- RLS, actor tracking and append-only snapshot trigger remain unchanged.
create function public.compass_architect_deep_audit_valid(value jsonb, p_client_id uuid default null)
returns boolean language plpgsql stable set search_path = '' as $$
declare item record; datum jsonb; v jsonb; checked_on date; host text; source text; search_check boolean; presence text; rank_value numeric;
begin
 if value is null or jsonb_typeof(value)<>'object' or pg_column_size(value)>300000 then return false;end if;
 for item in select * from jsonb_each(value) loop
  datum:=item.value;
  search_check:=item.key=any(array['google_organic','bing_organic','local_pack','bing_places','apple_maps','chatgpt','claude','grok']);
  if item.key<>all(array['brand_clarity','mobile_ux','navigation','conversion','trust','robots','sitemap','index_directives','canonicals','status_redirects','https','performance','schema','architecture','accessibility','titles','descriptions','headings','keyword_intent','freshness','duplicate_thin','gbp_identity','gbp_completeness','gbp_reviews','nap_consistency','citations','chatgpt_business_profile','backlinks','referring_quality','link_opportunity','unlinked_mentions','reputation','google_organic','bing_organic','local_pack','bing_places','apple_maps','competitors','chatgpt','claude','grok','social_identity','social_cadence','reels','blog_cadence','page_growth','google_ads','meta_ads','tracking_public','ga4','gsc','landing_alignment','consent','contact_channels','lead_friction','response_expectations','offer_campaigns','crm_visibility']) or jsonb_typeof(datum)<>'object'
    or not(datum ?& array['status','observed_on','source','observation','scope','corrective_action'])
    or datum-'status'-'observed_on'-'source'-'observation'-'scope'-'corrective_action'-'visibility'-'source_kind'<>'{}'::jsonb
    or (datum ? 'source_kind' and (datum->>'source_kind' is distinct from 'client_record' or p_client_id is null))
    or search_check is distinct from (datum ? 'visibility')
    or jsonb_typeof(datum->'status')<>'string'
    or jsonb_typeof(datum->'observed_on')<>'string'
    or jsonb_typeof(datum->'source')<>'string'
    or jsonb_typeof(datum->'observation')<>'string'
    or jsonb_typeof(datum->'scope')<>'string'
    or jsonb_typeof(datum->'corrective_action')<>'string'
    or datum->>'status' not in('strong','gap','mixed','unavailable','not_applicable')
    or datum->>'observed_on' !~ '^\d{4}-\d{2}-\d{2}$'
    or char_length(datum->>'source')>2048
    or char_length(btrim(datum->>'observation')) not between 1 and 1200
    or char_length(datum->>'observation')>1200
    or char_length(btrim(datum->>'scope')) not between 1 and 600
    or char_length(datum->>'scope')>600
    or char_length(btrim(datum->>'corrective_action')) not between 1 and 600
    or char_length(datum->>'corrective_action')>600
    then return false;end if;
  checked_on:=(datum->>'observed_on')::date;
  if checked_on>(current_timestamp at time zone 'America/Chicago')::date then return false;end if;
  source:=datum->>'source';
  if datum ? 'source_kind' then
   if p_client_id is null or source !~* ('^/clients/'||p_client_id::text||'(/(growth|keywords|maps|social|content|intelligence|authority|backlinks|citations|foundation|reports|inquiries|visibility-audit))?$') then return false;end if;
  else
   if source !~ '^https?://[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z0-9.-]+([/?#][^[:space:]]*)?$' then return false;end if;
   host:=substring(source from '^https?://([^/?#]+)');
   if host !~* '\.[a-z][a-z0-9-]*$' or host ~* '(^|\.)(localhost|local|internal|lan|home|onion)$' then return false;end if;
  end if;
  if search_check then
   v:=datum->'visibility';
   if jsonb_typeof(v)<>'object'
    or not(v ?& array['kind','query','market','environment'])
    or v-'kind'-'query'-'market'-'environment'-'rank'-'citation_url'<>'{}'::jsonb
    or jsonb_typeof(v->'kind')<>'string'
    or jsonb_typeof(v->'query')<>'string'
    or jsonb_typeof(v->'market')<>'string'
    or jsonb_typeof(v->'environment')<>'string'
    or char_length(btrim(v->>'query')) not between 1 and 400 or char_length(v->>'query')>400
    or char_length(btrim(v->>'market')) not between 1 and 200 or char_length(v->>'market')>200
    or char_length(btrim(v->>'environment')) not between 1 and 160 or char_length(v->>'environment')>160
    then return false;end if;
   presence:=v->>'kind';
   if item.key=any(array['chatgpt','claude','grok']) then
    if presence not in ('mentioned','not_mentioned_in_sample','unavailable','not_applicable') then return false;end if;
   elsif item.key=any(array['local_pack','bing_places','apple_maps']) then
    if presence not in ('ranked','listing_verified','not_seen_in_sample','unavailable','not_applicable') then return false;end if;
   else
    if presence not in ('ranked','not_seen_in_sample','unavailable','not_applicable') then return false;end if;
   end if;
   if (presence='unavailable') is distinct from (datum->>'status'='unavailable')
      or (presence='not_applicable') is distinct from (datum->>'status'='not_applicable') then return false;end if;
   if presence='ranked' then
    if not(v ? 'rank') or jsonb_typeof(v->'rank')<>'number' then return false;end if;
    rank_value:=(v->>'rank')::numeric;
    if rank_value<1 or rank_value>1000 or rank_value<>trunc(rank_value) then return false;end if;
   elsif v ? 'rank' then return false;end if;
   if v ? 'citation_url' then
    if item.key<>all(array['brand_clarity','mobile_ux','navigation','conversion','trust','robots','sitemap','index_directives','canonicals','status_redirects','https','performance','schema','architecture','accessibility','titles','descriptions','headings','keyword_intent','freshness','duplicate_thin','gbp_identity','gbp_completeness','gbp_reviews','nap_consistency','citations','chatgpt_business_profile','backlinks','referring_quality','link_opportunity','unlinked_mentions','reputation','google_organic','bing_organic','local_pack','bing_places','apple_maps','competitors','chatgpt','claude','grok','social_identity','social_cadence','reels','blog_cadence','page_growth','google_ads','meta_ads','tracking_public','ga4','gsc','landing_alignment','consent','contact_channels','lead_friction','response_expectations','offer_campaigns','crm_visibility']) or presence<>'mentioned' or jsonb_typeof(v->'citation_url')<>'string' then return false;end if;
    source:=v->>'citation_url';
    if char_length(source)>2048 or source !~ '^https?://[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z0-9.-]+([/?#][^[:space:]]*)?$' then return false;end if;
    host:=substring(source from '^https?://([^/?#]+)');
    if host !~* '\.[a-z][a-z0-9-]*$' or host ~* '(^|\.)(localhost|local|internal|lan|home|onion)$' then return false;end if;
   end if;
  end if;
 end loop;
 return true;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then return false;
end $$;
revoke all on function public.compass_architect_deep_audit_valid(jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.compass_architect_deep_audit_valid(jsonb,uuid) to authenticated;
alter table public.compass_sales_prospects
 add column architect_deep_audit jsonb not null default '{}'::jsonb,
 add constraint compass_architect_deep_audit_valid_check
 check(public.compass_architect_deep_audit_valid(architect_deep_audit)
  and (architect_status<>'not_started' or architect_deep_audit='{}'::jsonb));
-- Only the existing admin-protected update path may add evidence. New inserts
-- use the empty default; legacy writes omit this field and preserve evidence.
grant update (architect_deep_audit) on public.compass_sales_prospects to authenticated;
comment on column public.compass_sales_prospects.architect_deep_audit is 'Private evidence statuses and bounded public source observations for the fixed 58-check Architect rubric including eight distinct search surfaces. Not an overall score.';
-- REVIEW ONLY. Depends on the exact previously applied scorecard validator
-- and this candidate's deep evidence validator. No existing record rewrites.
-- Canonical client-scoped private immutable revisions, not prospect records.
create table public.client_visibility_audit_revisions (
 client_id uuid not null references public.clients(id) on delete restrict,
 revision integer not null check(revision between 1 and 100000),
 kind text not null check(kind in('finding','website','roadmap','baseline')),
 evidence jsonb not null default '{}'::jsonb,
 website_review jsonb,
 plan_30 text, plan_60 text, plan_90 text,
 change_note text not null check(char_length(btrim(change_note)) between 1 and 1000),
 recorded_by uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key (client_id,revision),
 check(public.compass_architect_deep_audit_valid(evidence,client_id)),
 check(public.compass_architect_website_valid(website_review,(current_timestamp at time zone 'America/Chicago')::date)),
 check(plan_30 is null or char_length(btrim(plan_30)) between 1 and 1000),
 check(plan_60 is null or char_length(btrim(plan_60)) between 1 and 1000),
 check(plan_90 is null or char_length(btrim(plan_90)) between 1 and 1000)
);
create unique index client_visibility_audit_one_baseline on public.client_visibility_audit_revisions(client_id) where kind='baseline';
alter table public.client_visibility_audit_revisions enable row level security;
revoke all on public.client_visibility_audit_revisions from public,anon,authenticated,service_role;
grant select on public.client_visibility_audit_revisions to authenticated;
grant insert(client_id,revision,kind,evidence,website_review,plan_30,plan_60,plan_90,change_note) on public.client_visibility_audit_revisions to authenticated;
create policy client_visibility_audit_admin_read on public.client_visibility_audit_revisions for select to authenticated using((select public.is_team_admin()));
create policy client_visibility_audit_admin_insert on public.client_visibility_audit_revisions for insert to authenticated with check((select public.is_team_admin()) and recorded_by=(select auth.uid()));

create function public.client_visibility_audit_stamp() returns trigger language plpgsql security invoker set search_path='' as $$
declare previous public.client_visibility_audit_revisions%rowtype;
 changed integer; expected integer;
begin
 if auth.uid() is null or not public.is_team_admin() then
  raise exception 'client_audit_admin_required' using errcode='42501';end if;
 if not exists(select 1 from public.clients where id=new.client_id and service_scope in ('full','map_tracking')) then
  raise exception 'client_audit_scope_required' using errcode='23514';end if;
 select * into previous from public.client_visibility_audit_revisions where client_id=new.client_id order by revision desc limit 1;
 expected:=coalesce(previous.revision,0)+1;
 if new.revision<>expected then raise exception 'client_audit_stale_revision' using errcode='23505';end if;
 -- No direct writer may erase evidence, jump revisions, replace a baseline,
 -- or rewrite other snapshot fields under one operation. Old rows are immutable.
 if new.kind='finding' then
  if new.website_review is distinct from previous.website_review or
    (new.plan_30,new.plan_60,new.plan_90) is distinct from (previous.plan_30,previous.plan_60,previous.plan_90)
    or not (new.evidence ?& array(select jsonb_object_keys(coalesce(previous.evidence,'{}'::jsonb)))) then
   raise exception 'client_audit_finding_scope' using errcode='23514';end if;
  select count(*) into changed from jsonb_each(new.evidence) e where e.value is distinct from coalesce(previous.evidence,'{}'::jsonb)->e.key;
  if changed<>1 then raise exception 'client_audit_one_finding' using errcode='23514';end if;
 elsif new.kind='website' then
  if new.evidence is distinct from coalesce(previous.evidence,'{}'::jsonb)
    or (new.plan_30,new.plan_60,new.plan_90) is distinct from (previous.plan_30,previous.plan_60,previous.plan_90)
    or new.website_review is null or new.website_review is not distinct from previous.website_review then
   raise exception 'client_audit_website_scope' using errcode='23514';end if;
 elsif new.kind='roadmap' then
  if new.evidence is distinct from coalesce(previous.evidence,'{}'::jsonb)
    or new.website_review is distinct from previous.website_review
    or (new.plan_30,new.plan_60,new.plan_90) is not distinct from (previous.plan_30,previous.plan_60,previous.plan_90) then
   raise exception 'client_audit_roadmap_scope' using errcode='23514';end if;
 elsif new.kind='baseline' then
  if previous.revision is null or (previous.evidence='{}'::jsonb and previous.website_review is null)
    or exists(select 1 from public.client_visibility_audit_revisions where client_id=new.client_id and kind='baseline')
    or (new.evidence,new.website_review,new.plan_30,new.plan_60,new.plan_90) is distinct from
      (previous.evidence,previous.website_review,previous.plan_30,previous.plan_60,previous.plan_90) then
   raise exception 'client_audit_baseline_must_freeze_existing_snapshot' using errcode='23514';end if;
 end if;
 new.recorded_by:=auth.uid();
 new.recorded_at:=clock_timestamp();
 return new;
end $$;
revoke all on function public.client_visibility_audit_stamp() from public,anon,authenticated,service_role;
create trigger client_visibility_audit_stamp before insert on public.client_visibility_audit_revisions for each row execute function public.client_visibility_audit_stamp();
comment on table public.client_visibility_audit_revisions is 'Compass Zero Day Audit private client snapshots; one explicitly frozen actual observed baseline, append-only findings, website review, and roadmap. Not proof of pre-engagement history or authorization for delivery/publishing.';
