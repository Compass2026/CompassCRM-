-- Review-only candidate: Core50 baseline plus append-only growth; no paid enrollment.
-- Deployment preflight must compare the exact three live checksums before applying.
DO $check$
BEGIN
  IF md5(pg_get_functiondef('public.core_keyword_lists_guard()'::regprocedure)) <> '73778862578cdd195a13f658bdc3638a'
    OR md5(pg_get_functiondef('public.normalize_tracked_keywords(uuid,int)'::regprocedure)) <> '5f37e2a2bfe68ba99453122201605fcf'
    OR md5(pg_get_functiondef('public.site_program_readiness(uuid)'::regprocedure)) <> '8f0697b3e4ee2e8e507c9f0afeb9a2da'
  THEN RAISE EXCEPTION 'Unexpected Core50 predecessor: stop and review'; END IF;
END $check$;
ALTER TABLE public.core_keyword_lists DROP CONSTRAINT core_keyword_lists_keyword_ids_check;
ALTER TABLE public.core_keyword_lists ADD CONSTRAINT core_keyword_lists_keyword_ids_check
  CHECK (cardinality(keyword_ids) BETWEEN 1 AND 100);
CREATE OR REPLACE FUNCTION public.core_keyword_lists_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare n int; multi boolean; ws client_brand_workspaces; prior core_keyword_lists; growth boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'A core keyword list is kept; propose a new version instead' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'proposed' or new.approved_by is not null or new.approved_at is not null then
      raise exception 'A core keyword list starts as a proposal' using errcode = '23514';
    end if;
    select count(distinct k.id) into n from keywords k
     where k.client_id = new.client_id and k.is_active and k.id = any(new.keyword_ids);
    if n <> cardinality(new.keyword_ids) then
      raise exception 'Every core keyword is a distinct, active keyword of this client' using errcode = '23514';
    end if;
    multi := exists (select 1 from client_brand_workspaces w where w.client_id = new.client_id);
    if multi and new.brand_workspace_id is null then
      raise exception 'A multi-brand client''s core list names its brand site' using errcode = '23514';
    elsif not multi and new.brand_workspace_id is not null then
      raise exception 'A single-site client''s core list names no brand site' using errcode = '23514';
    end if;
    if multi then
      select * into ws from client_brand_workspaces where id = new.brand_workspace_id and client_id = new.client_id;
      if ws.id is null then
        raise exception 'The brand site belongs to another client' using errcode = '23514';
      end if;
      if exists (select 1 from keywords k where k.id = any(new.keyword_ids)
                  and core_site_of_keyword(new.client_id, k.id) is distinct from ws.id) then
        raise exception 'Every core keyword of % is for a service of that site', ws.name using errcode = '23514';
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('core-list:' || new.client_id::text, 0));
    select coalesce(max(version), 0) + 1 into new.version from core_keyword_lists
     where client_id = new.client_id and brand_workspace_id is not distinct from new.brand_workspace_id;
    new.proposed_at := now();
    return new;
  end if;
  if (new.id, new.client_id, new.brand_workspace_id, new.version, new.keyword_ids, new.source_ref, new.proposed_at)
     is distinct from (old.id, old.client_id, old.brand_workspace_id, old.version, old.keyword_ids, old.source_ref, old.proposed_at) then
    raise exception 'A core keyword list does not change; propose a new version' using errcode = '42501';
  end if;
  if new.status = old.status then
    if (new.approved_by, new.approved_at) is distinct from (old.approved_by, old.approved_at) then
      raise exception 'Approval attribution is not editable' using errcode = '42501';
    end if;
  elsif old.status = 'proposed' and new.status = 'approved' then
    if not post_caller_is_human() then
      raise exception 'Only a signed-in teammate approves a core keyword list' using errcode = '42501';
    end if;
    -- Serialize approvals with proposal version assignment. Never allow a stale
    -- approval to roll back a newer approved version (even if since revoked).
    perform pg_advisory_xact_lock(hashtextextended('core-list:' || new.client_id::text, 0));
    select * into prior from core_keyword_lists
     where client_id = new.client_id and brand_workspace_id is not distinct from new.brand_workspace_id
       and approved_at is not null and id <> new.id
     order by version desc limit 1;
    if prior.id is not null and new.version <= prior.version then
      raise exception 'core_list_stale: review the newest approved version first' using errcode = '23514';
    end if;
    growth := cardinality(new.keyword_ids) > 50 or coalesce(cardinality(prior.keyword_ids),0) > 50;
    if growth and (prior.id is null or cardinality(prior.keyword_ids) < 50 or cardinality(new.keyword_ids) < cardinality(prior.keyword_ids)
       or new.keyword_ids[1:cardinality(prior.keyword_ids)] is distinct from prior.keyword_ids) then
      raise exception 'core_list_growth_prefix: expansion must preserve the entire preceding approved ordered list' using errcode = '23514';
    end if;
    if growth and exists (
      select 1 from unnest(new.keyword_ids) with ordinality x(id,pos)
      join keywords k on k.id = x.id
      where x.pos > 50 and (k.core_parent_keyword_id is not null or exists (
        select 1 from unnest(new.keyword_ids) with ordinality y(id,pos)
        join keywords j on j.id = y.id
        where y.pos < x.pos
          and btrim(regexp_replace(lower(j.keyword), '[^[:alnum:]]+', ' ', 'g'))
            = btrim(regexp_replace(lower(k.keyword), '[^[:alnum:]]+', ' ', 'g'))
      ))
    ) then
      raise exception 'core_list_growth_duplicate: new terms must be distinct normalized direct targets, not child keywords' using errcode = '23514';
    end if;
    -- 50–100 valid keywords, judged now (not at proposal): distinct,
    -- active, with a recorded intent, and for a brand site a service that
    -- site owns. An incomplete list stays a visible proposal.
    select count(distinct k.id) into n from keywords k
     where k.id = any(new.keyword_ids) and k.client_id = new.client_id and k.is_active and k.intent is not null
       and (new.brand_workspace_id is null or exists (
             select 1 from client_brand_workspaces w where w.id = new.brand_workspace_id and core_site_of_keyword(new.client_id, k.id) = w.id));
    if cardinality(new.keyword_ids) not between 50 and 100 or n <> cardinality(new.keyword_ids) then
      raise exception 'core_list_incomplete: a core keyword list is approved with 50–100 valid keywords (active, intent recorded, the site''s own services); this one has % valid of %',
        n, cardinality(new.keyword_ids) using errcode = '23514';
    end if;
    new.approved_by := task_actor(); new.approved_at := now();
    perform set_config('compass.core_supersede', 'on', true);
    update core_keyword_lists set status = 'superseded'
     where client_id = new.client_id and brand_workspace_id is not distinct from new.brand_workspace_id
       and status = 'approved' and id <> new.id;
    perform set_config('compass.core_supersede', '', true);
    -- Expansion is a publishing scope change, not paid tracking enrollment.
    -- Ordinary 50-to-50 replacements keep the previous baseline rule but
    -- preserve separately enabled tracking on other sites' approved growth.
    if not growth then
      update keywords k set is_tracked = (k.id = any(new.keyword_ids) or exists (
           select 1 from core_keyword_lists l where l.client_id = new.client_id and l.status = 'approved'
             and l.id <> new.id and l.brand_workspace_id is distinct from new.brand_workspace_id
             and (k.id = any(l.keyword_ids[1:50]) or
                  (k.is_tracked and k.id = any(l.keyword_ids[51:100])))))
       where k.client_id = new.client_id and k.is_active;
    end if;
  elsif new.status = 'superseded' then
    -- Withdrawn proposal or revoked approval (a teammate), or replaced by a newer approval.
    if not post_caller_is_human() and coalesce(current_setting('compass.core_supersede', true), '') <> 'on' then
      raise exception 'Only a signed-in teammate withdraws or revokes a core keyword list' using errcode = '42501';
    end if;
    new.approved_by := old.approved_by; new.approved_at := old.approved_at;
  else
    raise exception 'A core keyword list moves proposed → approved → superseded only' using errcode = '23514';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.normalize_tracked_keywords(p_client_id uuid, p_target integer DEFAULT 50)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_n int;
begin
  if exists (select 1 from core_keyword_lists l where l.client_id = p_client_id and l.status = 'approved') then
    update keywords k
       set is_tracked = exists (select 1 from core_keyword_lists l where l.client_id = p_client_id and l.status = 'approved' and (k.id = any(l.keyword_ids[1:50]) or (k.is_tracked and k.id = any(l.keyword_ids[51:100]))))
     where k.client_id = p_client_id and k.is_active
       and k.is_tracked is distinct from exists (select 1 from core_keyword_lists l where l.client_id = p_client_id and l.status = 'approved' and (k.id = any(l.keyword_ids[1:50]) or (k.is_tracked and k.id = any(l.keyword_ids[51:100]))));
    get diagnostics v_n = row_count;
    return v_n;
  end if;
  with ranked as (
    select k.id,
           row_number() over (
             order by k.is_money desc,
                      case k.priority when 'p1' then 1 when 'p2' then 2 else 3 end,
                      k.volume desc nulls last,
                      k.created_at
           ) as rn
    from keywords k
    where k.client_id = p_client_id and k.is_active
  )
  update keywords k
  set is_tracked = (r.rn <= p_target)
  from ranked r
  where k.id = r.id and k.is_tracked is distinct from (r.rn <= p_target);
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION public.site_program_readiness(p_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  c clients;
  prog record;
  l core_keyword_lists;
  la core_keyword_lists;
  v_multi boolean;
  v_geo boolean;
  v_geo_status jsonb;
  v_programs jsonb := '[]'::jsonb;
  v_exclude text[];
  v_states text[];
  v_claims jsonb;
  v_usable int;
  v_proof jsonb;
  v_own_work int;
  v_run record;
  v_conflicts int;
  v_conflicts_by jsonb;
  v_kw jsonb;
  v_pages jsonb;
  v_b jsonb;
  v_c jsonb;
  v_warn jsonb;
  v_b_status text;
  v_c_status text;
  v_services int;
  v_brand_ok boolean;
begin
  if current_user in ('authenticated', 'anon') and not coalesce((select is_team()), false) then
    raise exception 'Site-program readiness is for the Compass team.' using errcode = '42501';
  end if;
  select * into c from clients where id = p_client_id;
  if c.id is null then
    raise exception 'No client %.', p_client_id using errcode = 'P0002';
  end if;
  v_multi := exists (select 1 from client_brand_workspaces w where w.client_id = c.id);
  v_geo_status := place_reference_status();
  v_geo := coalesce((v_geo_status->>'ok')::boolean, false);

  -- Client-wide evidence, read once. Claims and assets carry no site.
  select jsonb_build_object(
           'usable', count(*) filter (where status::text = 'confirmed' or (status::text = 'sourced' and nullif(btrim(source), '') is not null)),
           'confirmed', count(*) filter (where status::text = 'confirmed'),
           'sourced', count(*) filter (where status::text = 'sourced'),
           'sourced_without_source', count(*) filter (where status::text = 'sourced' and nullif(btrim(source), '') is null),
           'unverified', count(*) filter (where status::text = 'unverified'),
           'oldest_recorded', min(created_at)::date, 'newest_recorded', max(created_at)::date,
           'newest_confirmed', max(confirmed_on)::date,
           'review_dates', null),
         count(*) filter (where status::text = 'confirmed' or (status::text = 'sourced' and nullif(btrim(source), '') is not null))
    into v_claims, v_usable
    from claims where client_id = c.id;
  select jsonb_build_object(
           'photos', count(*) filter (where kind::text = 'photo'),
           'own_work_approved', count(*) filter (where kind::text = 'photo' and depicts_own_work
                                                  and creative_use = 'approved' and creative_reviewed_at is not null),
           'creative_approved', count(*) filter (where creative_use = 'approved' and creative_reviewed_at is not null),
           'unreviewed', count(*) filter (where creative_reviewed_at is null),
           'newest_review', max(creative_reviewed_at)::date),
         count(*) filter (where kind::text = 'photo' and depicts_own_work and creative_use = 'approved' and creative_reviewed_at is not null)
    into v_proof, v_own_work
    from brand_assets where client_id = c.id;
  select r.status, r.engine_version, coalesce(r.finished_at, r.created_at) as at into v_run
    from authority_runs r where r.client_id = c.id and r.status in ('completed', 'degraded')
   order by coalesce(r.finished_at, r.created_at) desc limit 1;
  -- Unreadable (a grant changed under it) → unknown, never 0, and Gate C
  -- cannot be ready.
  begin
    v_conflicts_by := promotion_hold_conflict_counts(c.id);
    v_conflicts := (v_conflicts_by->>'total')::int;
  exception when insufficient_privilege then
    v_conflicts := null;
    v_conflicts_by := null;
  end;

  for prog in
    select w.id, w.name, w.website_url as site_url, w.status::text as brand_status, w.service_ids, w.blog_site_id as site_id
      from client_brand_workspaces w where w.client_id = c.id
    union all
    select null::uuid, c.name, c.website_url, null, null,
           (select s.id from sites s where s.client_id = c.id order by s.created_at, s.id limit 1)
     where not v_multi
    order by 2, 1
  loop
    -- The list: the newest approved version, else the newest proposal (shown,
    -- never green). Approval is read from status / approved_at only.
    select * into la from core_keyword_lists x
     where x.client_id = c.id and x.brand_workspace_id is not distinct from prog.id and x.status = 'approved'
     order by x.version desc limit 1;
    select * into l from core_keyword_lists x
     where x.client_id = c.id and x.brand_workspace_id is not distinct from prog.id
       and (la.id is null or x.id = la.id)
     order by x.version desc limit 1;

    v_exclude := array(select distinct core_place_norm(t) from regexp_split_to_table(lower(c.name || ' ' || coalesce(prog.name, '')), '[^a-z'']+') t
                        where length(replace(t, '''', '')) >= 4);
    v_states := array(select distinct x from (
                  select upper(btrim(c.state)) x
                  union all select upper(btrim(lo.state)) from locations lo where lo.client_id = c.id and lo.is_active
                  union all select upper(btrim(m.state)) from client_service_markets m
                   where m.client_id = c.id and (m.brand_workspace_id is null or m.brand_workspace_id is not distinct from prog.id)) s
                  where x ~ '^[A-Z]{2}$');

    -- One row per list member, with its owner and geography.
    with members as (
      select u.ord, u.kid, k.id, k.keyword, k.intent, k.is_active, k.city, k.market_id
        from unnest(coalesce(l.keyword_ids, '{}')) with ordinality u(kid, ord)
        left join keywords k on k.id = u.kid and k.client_id = c.id),
    owned as materialized (
      select m.*, case when m.id is not null and m.is_active then keyword_owner(c.id, prog.id, m.id, null) end as o
        from members m),
    geo as (
      select o.*,
             (select jsonb_agg(jsonb_build_object('place', p.place, 'state', p.state, 'basis', p.basis,
                       'market', exists (select 1 from client_service_markets mk
                                          where mk.client_id = c.id and mk.status = 'approved'
                                            and (mk.brand_workspace_id is null or mk.brand_workspace_id is not distinct from prog.id)
                                            and core_place_norm(mk.city) = p.norm
                                            and (nullif(btrim(mk.state), '') is null or upper(btrim(mk.state)) = p.state)))
                       order by p.pos)
                from core_places_in(o.keyword, v_states, v_exclude) p) as places,
             coalesce((select mk.city from client_service_markets mk where mk.id = o.market_id and mk.client_id = c.id),
                      nullif(btrim(o.city), '')) as structured_city
        from owned o where o.id is not null and o.is_active),
    judged as (
      select g.*,
             case when g.o->>'problem_code' is not null then g.o->>'problem_code'
                  when not core_owner_allows(g.o->>'role', 'post', g.intent) then 'owner_role_not_allowed' end as post_code,
             case when g.o->>'problem_code' is not null then g.o->>'problem_code'
                  when g.o->>'role' = 'blog' then 'keyword_already_owned'
                  when not core_owner_allows(g.o->>'role', 'blog', g.intent) then 'owner_role_not_allowed' end as blog_code,
             case when g.o->>'problem_code' is not null then g.o->>'problem_code'
                  when not core_owner_allows(g.o->>'role', 'refresh', g.intent) then 'owner_role_not_allowed' end as refresh_code,
             case
               when not v_geo then 'unassessed'
               when g.structured_city is not null then
                 case when exists (select 1 from jsonb_array_elements(coalesce(g.places, '[]')) e
                                    where core_place_norm(e->>'place') is distinct from core_place_norm(g.structured_city))
                      then 'mismatch' else 'structured' end
               when g.places is null then 'none'
               when exists (select 1 from jsonb_array_elements(g.places) e where not (e->>'market')::boolean) then 'without_market'
               else 'text_only'
             end as geography
        from geo g)
    select jsonb_build_object(
             'members', (select count(*) from members),
             'distinct', (select count(distinct kid) from members),
             'missing', (select count(*) from members where id is null),
             'inactive', (select count(*) from members where id is not null and not is_active),
             'intent_missing', (select count(*) from members where id is not null and is_active and intent is null),
             'intents', jsonb_build_object(
               'informational', count(*) filter (where intent = 'informational'),
               'commercial', count(*) filter (where intent = 'commercial'),
               'transactional', count(*) filter (where intent = 'transactional'),
               'navigational', count(*) filter (where intent = 'navigational'),
               'none', count(*) filter (where intent is null)),
             'owners', jsonb_build_object(
               'post', jsonb_build_object('ok', count(*) filter (where post_code is null),
                 'problems', coalesce((select jsonb_object_agg(x.code, x.n) from (select post_code code, count(*) n from judged where post_code is not null group by 1) x), '{}')),
               'blog', jsonb_build_object('ok', count(*) filter (where blog_code is null),
                 'problems', coalesce((select jsonb_object_agg(x.code, x.n) from (select blog_code code, count(*) n from judged where blog_code is not null group by 1) x), '{}')),
               'refresh', jsonb_build_object('ok', count(*) filter (where refresh_code is null),
                 'problems', coalesce((select jsonb_object_agg(x.code, x.n) from (select refresh_code code, count(*) n from judged where refresh_code is not null group by 1) x), '{}'))),
             'roles', coalesce((select jsonb_object_agg(x.r, x.n) from (select coalesce(o->>'role', 'none') r, count(*) n from judged group by 1) x), '{}'),
             'geography', jsonb_build_object(
               'structured', count(*) filter (where geography = 'structured'),
               'none', count(*) filter (where geography = 'none'),
               'text_only', count(*) filter (where geography = 'text_only'),
               'without_market', count(*) filter (where geography = 'without_market'),
               'mismatch', count(*) filter (where geography = 'mismatch'),
               'unassessed', count(*) filter (where geography = 'unassessed')),
             'problems', coalesce((select jsonb_agg(jsonb_build_object('keyword_id', j.id, 'keyword', j.keyword,
                                     'owner', j.post_code, 'owner_detail', j.o->>'problem',
                                     'geography', case when j.geography in ('text_only', 'without_market', 'mismatch') then j.geography end,
                                     'places', j.places, 'structured_city', j.structured_city) order by j.ord)
                                     from judged j
                                    where j.post_code is not null
                                       or j.geography in ('text_only', 'without_market', 'mismatch')), '[]'),
             'urls', coalesce((select jsonb_agg(jsonb_build_object('url', x.url, 'keywords', x.n) order by x.n desc, x.url)
                                 from (select o->>'url' url, count(*) n from judged where o->>'url' is not null group by 1) x), '[]'))
      into v_kw
      from judged;

    -- Owner pages: the resolver's own reading of the latest check (a http
    -- soft_404 defers to the latest rendered check).
    with u as (select e->>'url' url, (e->>'keywords')::int n from jsonb_array_elements(v_kw->'urls') e),
    chk as (
      select u.url, u.n, ck.verdict, ck.checked_at
        from u
        left join lateral (
          select x.verdict, x.checked_at from (
            select h.id, (h.method = 'http' and h.verdict = 'soft_404') as soft
              from owner_page_checks h where h.client_id = c.id and h.url_norm = u.url
             order by h.checked_at desc, h.id desc limit 1) f
          cross join lateral (
            select r.verdict, r.checked_at from owner_page_checks r
             where r.client_id = c.id and r.url_norm = u.url
               and (r.id = f.id or (f.soft and r.method = 'rendered'))
             order by (r.method = 'rendered') desc, r.checked_at desc, r.id desc limit 1) x) ck on true)
    select jsonb_build_object(
             'urls', count(*),
             'live', count(*) filter (where verdict = 'live' and checked_at >= now() - interval '45 days'),
             'stale', count(*) filter (where verdict = 'live' and checked_at < now() - interval '45 days'),
             'unchecked', count(*) filter (where verdict is null),
             'not_live', coalesce(jsonb_agg(jsonb_build_object('url', url, 'verdict', verdict, 'checked_on', checked_at::date))
                                    filter (where verdict is not null and verdict <> 'live'), '[]'),
             'oldest_check', min(checked_at)::date,
             'top_url', (select u2.url from u u2 order by u2.n desc, u2.url limit 1),
             'top_keywords', max(n),
             'top_share', case when (v_kw->>'members')::int > 0 then round(max(n)::numeric / (v_kw->>'members')::int, 2) end)
      into v_pages
      from chk;

    -- Gate B.
    v_b := '[]'::jsonb;
    v_warn := '[]'::jsonb;
    if nullif(btrim(prog.site_url), '') is null then
      v_b := v_b || jsonb_build_object('code', 'program_site_missing', 'severity', 'blocked');
    end if;
    if l.id is null then
      v_b := v_b || jsonb_build_object('code', 'list_missing', 'severity', 'blocked');
    else
      if l.status <> 'approved' then
        v_b := v_b || jsonb_build_object('code', 'list_not_approved', 'severity', 'blocked', 'detail', 'v' || l.version || ' is ' || l.status);
      end if;
      if (v_kw->>'members')::int not between 50 and 100 or (v_kw->>'distinct')::int <> (v_kw->>'members')::int then
        v_b := v_b || jsonb_build_object('code', 'list_size', 'severity', 'blocked', 'count', (v_kw->>'distinct')::int);
      end if;
      if (v_kw->>'missing')::int > 0 then
        v_b := v_b || jsonb_build_object('code', 'keyword_missing', 'severity', 'blocked', 'count', (v_kw->>'missing')::int);
      end if;
      if (v_kw->>'inactive')::int > 0 then
        v_b := v_b || jsonb_build_object('code', 'keyword_inactive', 'severity', 'blocked', 'count', (v_kw->>'inactive')::int);
      end if;
      if (v_kw->>'intent_missing')::int > 0 then
        v_b := v_b || jsonb_build_object('code', 'intent_missing', 'severity', 'blocked', 'count', (v_kw->>'intent_missing')::int);
      end if;
      v_b := v_b || coalesce((
        select jsonb_agg(jsonb_build_object('code', 'owner:' || e.key,
                 'severity', case when e.key = 'page_not_verified' then 'not_verified' else 'blocked' end,
                 'count', e.value::int) order by e.key)
          from jsonb_each(v_kw->'owners'->'post'->'problems') e), '[]');
      v_b := v_b || coalesce((
        select jsonb_agg(jsonb_build_object('code', 'place_' || x.k,
                 'severity', case x.k when 'without_market' then 'blocked' else 'not_verified' end,
                 'count', x.n) order by x.k)
          from (select e.key k, e.value::int n from jsonb_each(v_kw->'geography') e
                 where e.key in ('text_only', 'without_market', 'mismatch') and e.value::int > 0) x), '[]');
      if (v_kw->'geography'->>'unassessed')::int > 0 then
        v_b := v_b || jsonb_build_object('code', 'geography_unassessed', 'severity', 'not_verified',
                                          'count', (v_kw->'geography'->>'unassessed')::int,
                                          'detail', 'The place reference is not place-names-v1 as generated ('
                                                    || coalesce(v_geo_status->>'problem', 'unknown') || '; supabase/seeds/place-names-v1.sql).');
      end if;
      v_warn := v_warn || coalesce((
        select jsonb_agg(jsonb_build_object('code', 'intent_absent', 'detail', i) order by i)
          from unnest(array['informational', 'commercial', 'transactional', 'navigational']) i
         where (v_kw->'intents'->>i)::int = 0), '[]');
      if (v_pages->>'top_share')::numeric >= 0.5 and (v_kw->>'members')::int >= 10 then
        v_warn := v_warn || jsonb_build_object('code', 'owner_concentration',
                   'detail', (v_pages->>'top_keywords') || ' of ' || (v_kw->>'members') || ' on ' || (v_pages->>'top_url'));
      end if;
      if (v_kw->'owners'->'blog'->>'ok')::int < 8 then
        v_warn := v_warn || jsonb_build_object('code', 'blog_supply_low', 'count', (v_kw->'owners'->'blog'->>'ok')::int);
      end if;
    end if;
    v_b_status := case when exists (select 1 from jsonb_array_elements(v_b) e where e->>'severity' = 'blocked') then 'blocked'
                       when jsonb_array_length(v_b) > 0 then 'not_verified' else 'ready' end;

    -- Gate C.
    v_c := '[]'::jsonb;
    if v_b_status <> 'ready' then
      v_c := v_c || jsonb_build_object('code', 'strategy_not_ready', 'severity', v_b_status);
    end if;
    v_brand_ok := case when v_multi then prog.brand_status = 'approved'
                       else exists (select 1 from brand_boards b where b.client_id = c.id and b.status::text = 'approved') end;
    if not v_brand_ok then
      v_c := v_c || jsonb_build_object('code', 'brand_not_approved', 'severity', 'blocked');
    end if;
    select count(*) into v_services from services s
     where s.client_id = c.id and s.status::text = 'approved' and (not v_multi or s.id = any(coalesce(prog.service_ids, '{}')));
    if v_services = 0 then
      v_c := v_c || jsonb_build_object('code', 'services_missing', 'severity', 'blocked');
    end if;
    if v_usable = 0 then
      v_c := v_c || jsonb_build_object('code', 'claims_missing', 'severity', 'blocked');
    elsif v_multi then
      v_c := v_c || jsonb_build_object('code', 'claims_client_scope', 'severity', 'not_verified',
                                        'detail', 'Claims carry no brand site; none is verified for this site.');
    elsif v_usable < 3 then
      v_c := v_c || jsonb_build_object('code', 'claims_thin', 'severity', 'limited', 'count', v_usable);
    end if;
    if v_multi then
      v_c := v_c || jsonb_build_object('code', 'proof_client_scope', 'severity', 'limited',
                                        'detail', 'Assets carry no brand site; no own-work proof is verified for this site.');
    elsif v_own_work = 0 then
      v_c := v_c || jsonb_build_object('code', 'proof_own_work_missing', 'severity', 'limited');
    elsif v_own_work < 6 then
      v_c := v_c || jsonb_build_object('code', 'proof_thin', 'severity', 'limited', 'count', v_own_work);
    end if;
    if v_usable > 0 then
      v_warn := v_warn || jsonb_build_object('code', 'claims_no_review_date',
                 'detail', 'Claims record no expiry or review date yet (W1 / P0.3).');
      if (v_claims->>'confirmed')::int = 0 then
        v_warn := v_warn || jsonb_build_object('code', 'claims_unconfirmed');
      end if;
    end if;
    -- Existing content promoting a held offering (client-wide: posts and
    -- drafts carry no reliable site). Known → limited: each item is refused
    -- at its next step and new drafts are checked anyway. Unknown → not
    -- verified.
    if v_conflicts is null then
      v_c := v_c || jsonb_build_object('code', 'hold_conflicts_unverified', 'severity', 'not_verified',
               'detail', 'promotion_hold_conflict_counts() is not readable by this caller.');
    elsif v_conflicts > 0 then
      v_c := v_c || jsonb_build_object('code', 'hold_conflicts_open', 'severity', 'limited', 'count', v_conflicts,
               'detail', (select string_agg(k.key || ' ' || k.value, ', ' order by k.key) from jsonb_each_text(v_conflicts_by->'by_kind') k));
    end if;
    if v_run.at is null then
      v_warn := v_warn || jsonb_build_object('code', 'authority_never_run');
    elsif l.status = 'approved' and v_run.at < l.approved_at then
      v_warn := v_warn || jsonb_build_object('code', 'authority_predates_list');
    end if;
    v_c_status := case when exists (select 1 from jsonb_array_elements(v_c) e where e->>'severity' = 'blocked') then 'blocked'
                       when exists (select 1 from jsonb_array_elements(v_c) e where e->>'severity' = 'not_verified') then 'not_verified'
                       when jsonb_array_length(v_c) > 0 then 'limited' else 'ready' end;

    v_programs := v_programs || jsonb_build_object(
      'program_id', prog.id,
      'name', prog.name,
      'site_url', prog.site_url,
      'site_id', prog.site_id,
      'list', case when l.id is null then null else jsonb_build_object(
                'id', l.id, 'version', l.version, 'status', l.status, 'approved', l.status = 'approved',
                'approved_at', l.approved_at, 'size', (v_kw->>'distinct')::int) end,
      'newer_proposal', (select jsonb_build_object('id', x.id, 'version', x.version, 'status', x.status, 'size', cardinality(x.keyword_ids))
                           from core_keyword_lists x
                          where x.client_id = c.id and x.brand_workspace_id is not distinct from prog.id
                            and x.status <> 'approved' and x.version > coalesce(la.version, 0) and la.id is not null
                          order by x.version desc limit 1),
      'intents', case when l.id is null then null else v_kw->'intents' end,
      'owners', case when l.id is null then null else v_kw->'owners' end,
      'roles', case when l.id is null then null else v_kw->'roles' end,
      'owner_pages', case when l.id is null then null else v_pages end,
      'geography', case when l.id is null then null else (v_kw->'geography') || jsonb_build_object('assessed', v_geo) end,
      'markets', jsonb_build_object(
         'recorded', (select count(*) from client_service_markets m where m.client_id = c.id
                       and (m.brand_workspace_id is null or m.brand_workspace_id is not distinct from prog.id)),
         'approved', (select count(*) from client_service_markets m where m.client_id = c.id and m.status = 'approved'
                       and (m.brand_workspace_id is null or m.brand_workspace_id is not distinct from prog.id))),
      'holds', jsonb_build_object(
         'active', (select count(*) from client_promotion_holds h where h.client_id = c.id and h.status = 'held'
                     and (h.brand_workspace_id is null or h.brand_workspace_id is not distinct from prog.id)),
         'open_conflicts_client', v_conflicts,
         'open_conflicts_by_kind', v_conflicts_by->'by_kind'),
      'brand', jsonb_build_object('approved', v_brand_ok, 'source', case when v_multi then 'brand_site' else 'brand_board' end),
      'services_approved', v_services,
      'claims', v_claims || jsonb_build_object('scope', 'client',
                  'site_usable', case when v_multi then null else v_usable end),
      'proof', v_proof || jsonb_build_object('scope', 'client',
                  'site_own_work_approved', case when v_multi then null else v_own_work end),
      'authority', jsonb_build_object('scope', 'client', 'last_run_at', v_run.at, 'status', v_run.status,
                  'engine_version', v_run.engine_version,
                  'age_days', case when v_run.at is not null then (now()::date - v_run.at::date) end,
                  'predates_list_approval', case when v_run.at is not null and l.status = 'approved' then v_run.at < l.approved_at end),
      'onboarding', (select jsonb_build_object(
                        'client_level', coalesce(jsonb_object_agg(x.status, x.n) filter (where x.lvl = 'client'), '{}'),
                        'site_level', coalesce(jsonb_object_agg(x.status, x.n) filter (where x.lvl = 'site'), '{}'))
                       from (select case when i.site_id is null then 'client' else 'site' end lvl, i.status, count(*) n
                               from client_onboarding_items i
                              where i.client_id = c.id and i.location_id is null
                                and (i.site_id is null or i.site_id is not distinct from prog.site_id)
                              group by 1, 2) x),
      'problems', case when l.id is null then '[]'::jsonb else v_kw->'problems' end,
      'gate_b', jsonb_build_object('status', v_b_status, 'reasons', v_b),
      'gate_c', jsonb_build_object('status', v_c_status, 'reasons', v_c),
      'warnings', v_warn);
  end loop;

  return jsonb_build_object(
    'version', 'site-program-readiness/v1',
    'client_id', c.id,
    'client', c.name,
    'as_of', now(),
    'multi_brand', v_multi,
    'geography', jsonb_build_object('assessed', v_geo, 'reference', v_geo_status,
       'sources', (select coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'sha256', s.source_sha256,
                                    'names', s.names, 'loaded_at', s.loaded_at) order by s.loaded_at), '[]')
                     from place_name_sources s)),
    'programs', v_programs);
end $function$;
