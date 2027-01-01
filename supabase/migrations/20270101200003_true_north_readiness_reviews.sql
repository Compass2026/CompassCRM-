-- True North reporting acceptance; onboarding and provider data remain authoritative.
-- No enrollment, data grant, publication, or backfill. Empty = not reviewed.
create table public.true_north_readiness_reviews (
 client_id uuid not null references public.clients(id) on delete restrict,
 scope_kind text not null check (scope_kind in ('client','site','brand','location')),
 scope_id uuid not null,
 source_key text not null check (source_key in ('ga4','gsc','bing_webmaster','gbp','apple','bing_places','chatgpt','citations','rankings','backlinks','social','delivery','intake','outcomes','paid','commerce','baseline')),
 revision integer not null check (revision > 0),
 status text not null check (status in ('unreviewed','missing','requested','partial','blocked','verified','not_applicable')),
 identity_note text not null default '' check (length(identity_note)<=400),
 evidence_note text not null default '' check (length(evidence_note)<=1600),
 data_through date,
 baseline_on date,
 next_action text not null default '' check (length(next_action)<=600),
 recorded_by uuid not null default auth.uid(),
 recorded_at timestamptz not null default now(),
 primary key(client_id,scope_kind,scope_id,source_key,revision),
 check (status <> 'verified' or (btrim(identity_note)<>'' and btrim(evidence_note)<>'' and data_through is not null)),
 check (status <> 'verified' or source_key <> 'baseline' or baseline_on is not null),
 check (status <> 'not_applicable' or btrim(evidence_note)<>''),
 check (status not in ('missing','requested','partial','blocked') or btrim(next_action)<>''),
 check ((identity_note || ' ' || evidence_note || ' ' || next_action) !~* '(password|passwd|api[_ -]?key|secret|token)\s*[:=]'),
 check (baseline_on is null or data_through is not null and baseline_on<=data_through)
);
alter table public.true_north_readiness_reviews enable row level security;
revoke all on public.true_north_readiness_reviews from public,anon,authenticated,service_role;
grant select on public.true_north_readiness_reviews to authenticated;
grant insert(client_id,scope_kind,scope_id,source_key,revision,status,identity_note,evidence_note,data_through,baseline_on,next_action) on public.true_north_readiness_reviews to authenticated;
create policy tn_read on public.true_north_readiness_reviews for select to authenticated
 using ((select public.is_team_admin()) and exists(select 1 from public.clients c where c.id=client_id and c.service_scope='full'));
create policy tn_insert on public.true_north_readiness_reviews for insert to authenticated
 with check ((select public.is_team_admin()) and (select public.post_caller_is_human()) and recorded_by=(select auth.uid()));
create function public.guard_true_north_review() returns trigger language plpgsql security invoker set search_path='' as $$
declare expected integer;
begin
 if auth.uid() is null or not public.is_team_admin() or not public.post_caller_is_human() then
   raise exception 'True North requires an authorized team administrator.' using errcode='42501'; end if;
 if not exists(select 1 from public.clients c where c.id=new.client_id and c.service_scope='full' and c.status in ('active','launching')) then
   raise exception 'Client is not in the active reporting scope.' using errcode='23514'; end if;
 if not (
   (new.scope_kind='client' and new.scope_id=new.client_id) or
   (new.scope_kind='site' and exists(select 1 from public.sites s where s.id=new.scope_id and s.client_id=new.client_id)) or
   (new.scope_kind='brand' and exists(select 1 from public.client_brand_workspaces b where b.id=new.scope_id and b.client_id=new.client_id and b.status in ('draft','approved'))) or
   (new.scope_kind='location' and exists(select 1 from public.citation_locations l where l.id=new.scope_id and l.client_id=new.client_id and l.status='active'))
 ) then raise exception 'Source scope must belong to this client.' using errcode='23514'; end if;
 if (new.scope_kind='location' and new.source_key not in ('gbp','apple','bing_places','citations')) or
    (new.scope_kind in ('site','brand') and new.source_key not in ('ga4','gsc','bing_webmaster','chatgpt','rankings','backlinks','social','delivery')) then
   raise exception 'Reporting source is not applicable to this scope.' using errcode='23514'; end if;
 if new.status='verified' and new.scope_kind='client' and new.source_key in ('ga4','gsc','bing_webmaster','chatgpt','rankings','backlinks','social','delivery','gbp','apple','bing_places','citations') then
  raise exception 'Record the exact website, brand or business location before verifying.' using errcode='23514'; end if;
 if new.status='verified' and ((new.scope_kind='site' and not exists(select 1 from public.sites s where s.id=new.scope_id and nullif(btrim(s.url),'') is not null)) or (new.scope_kind='brand' and not exists(select 1 from public.client_brand_workspaces b where b.id=new.scope_id and nullif(btrim(b.website_url),'') is not null))) then raise exception 'An exact website URL is required.' using errcode='23514'; end if;
 if new.data_through > current_date or new.baseline_on > current_date then
   raise exception 'Evidence cannot be dated in the future.' using errcode='23514'; end if;
 select coalesce(max(r.revision),0)+1 into expected from public.true_north_readiness_reviews r where
  r.client_id=new.client_id and r.scope_kind=new.scope_kind and r.scope_id=new.scope_id and r.source_key=new.source_key;
 if new.revision<>expected then raise exception 'Checklist changed. Refresh before saving.' using errcode='23505'; end if;
 new.recorded_at=clock_timestamp();new.recorded_by=auth.uid();return new;
end $$;
revoke all on function public.guard_true_north_review() from public,anon,authenticated,service_role;
create trigger tn_review_stamp before insert on public.true_north_readiness_reviews for each row execute function public.guard_true_north_review();
create view public.true_north_readiness_latest with (security_invoker=true) as
 select distinct on(client_id,scope_kind,scope_id,source_key) * from public.true_north_readiness_reviews
 order by client_id,scope_kind,scope_id,source_key,revision desc;
revoke all on public.true_north_readiness_latest from public,anon,authenticated,service_role;
grant select on public.true_north_readiness_latest to authenticated;
comment on table public.true_north_readiness_reviews is 'Append-only reporting acceptance reviews, separate from onboarding/access provisioning. Does not change provider, client, delivery, or billing state.';
