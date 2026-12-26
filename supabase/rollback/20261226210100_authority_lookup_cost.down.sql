-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_core_scope(uuid)','8d3a01ae8f6610e338922ad0406f87b2'),
  ('core_places_in(text,text[],text[])','b1e250feb9a2384d8e3753aeee73a5bb'),
  ('keyword_owner(uuid,uuid,uuid,text)','f0bbb636a88740986fd390a6d18623c9')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
CREATE OR REPLACE FUNCTION public.authority_core_scope(p_client_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  c clients;
  v_multi boolean;
  v_geo_status jsonb;
  v_geo boolean;
  prog record;
  la core_keyword_lists;
  lp core_keyword_lists;
  v_states text[];
  v_exclude text[];
  v_programs jsonb := '[]';
  v_keywords jsonb := '[]';
  v_kw jsonb;
begin
  -- The same door as authority_input(): a signed-in teammate, or the
  -- authority-run function (authenticator + service_role).
  if not (coalesce((select is_team()), false)
          or (session_user = 'authenticator' and coalesce(current_setting('role', true), '') = 'service_role')) then
    raise exception 'Authority is team-only' using errcode = '42501';
  end if;
  select * into c from clients where id = p_client_id;
  if c.id is null then return null; end if;

  v_multi := exists (select 1 from client_brand_workspaces w where w.client_id = c.id);
  v_geo_status := place_reference_status();
  v_geo := coalesce((v_geo_status->>'ok')::boolean, false);

  for prog in
    select w.id, w.name, w.website_url as site_url, w.service_ids
      from client_brand_workspaces w where w.client_id = c.id
    union all
    select null::uuid, c.name, c.website_url, null::uuid[] where not v_multi
    order by 2, 1
  loop
    la := null; lp := null;
    select * into la from core_keyword_lists x
     where x.client_id = c.id and x.brand_workspace_id is not distinct from prog.id and x.status = 'approved'
     order by x.version desc limit 1;
    -- The newest proposal newer than the approved list (or the newest
    -- proposal when nothing is approved): shown, never used.
    select * into lp from core_keyword_lists x
     where x.client_id = c.id and x.brand_workspace_id is not distinct from prog.id and x.status = 'proposed'
       and (la.id is null or x.version > la.version)
     order by x.version desc limit 1;

    v_programs := v_programs || jsonb_build_object(
      'program_id', prog.id, 'name', prog.name, 'website_url', prog.site_url,
      'service_ids', (select to_jsonb(array_agg(s order by s)) from unnest(prog.service_ids) s),
      'status', case when la.id is not null then 'approved' when lp.id is not null then 'proposed_only' else 'missing' end,
      'list', case when la.id is not null then jsonb_build_object(
                'id', la.id, 'version', la.version, 'approved_at', la.approved_at,
                'keyword_ids', (select to_jsonb(array_agg(distinct x order by x)) from unnest(la.keyword_ids) x)) end,
      'proposal', case when lp.id is not null then jsonb_build_object(
                'id', lp.id, 'version', lp.version, 'proposed_at', lp.proposed_at,
                'count', (select count(distinct x) from unnest(lp.keyword_ids) x)) end);

    if la.id is null then continue; end if;

    v_exclude := array(select distinct core_place_norm(t) from regexp_split_to_table(lower(c.name || ' ' || coalesce(prog.name, '')), '[^a-z'']+') t
                        where length(replace(t, '''', '')) >= 4);
    v_states := array(select distinct x from (
                  select upper(btrim(c.state)) x
                  union all select upper(btrim(lo.state)) from locations lo where lo.client_id = c.id and lo.is_active
                  union all select upper(btrim(m.state)) from client_service_markets m
                   where m.client_id = c.id and (m.brand_workspace_id is null or m.brand_workspace_id is not distinct from prog.id)) s
                  where x ~ '^[A-Z]{2}$');

    -- Every active keyword this program's approved list grounds, by
    -- core_keyword_grounding() itself (its program is the keyword's own).
    with grounded as materialized (
      select k.id, k.keyword, k.intent, k.service_id, k.market_id, k.city, k.core_parent_keyword_id, g.list_id, g.list_version, g.core_keyword_id
        from keywords k
        cross join lateral core_keyword_grounding(c.id, k.id) g
       where k.client_id = c.id and k.is_active
         -- only candidates (members and their children) are grounded; the
         -- grounding function itself decides
         and (k.id = any(la.keyword_ids) or k.core_parent_keyword_id = any(la.keyword_ids))
         and g.list_id = la.id),
    owned as materialized (
      select gr.*, keyword_owner(c.id, prog.id, gr.id, null) as o from grounded gr),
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
        from owned o),
    judged as (
      -- keyword_owner(…, purpose) is keyword_owner(…, null) plus the purpose
      -- tail; the eligibility gate also refuses a keyword with no intent.
      select g.*,
             case when g.intent is null then 'intent_missing'
                  when g.o->>'problem_code' is not null then g.o->>'problem_code'
                  when not core_owner_allows(g.o->>'role', 'post', g.intent) then 'owner_role_not_allowed' end as post_code,
             case when g.intent is null then 'intent_missing'
                  when g.o->>'problem_code' is not null then g.o->>'problem_code'
                  when g.o->>'role' = 'blog' then 'keyword_already_owned'
                  when not core_owner_allows(g.o->>'role', 'blog', g.intent) then 'owner_role_not_allowed' end as blog_code,
             case when g.intent is null then 'intent_missing'
                  when g.o->>'problem_code' is not null then g.o->>'problem_code'
                  when not core_owner_allows(g.o->>'role', 'refresh', g.intent) then 'owner_role_not_allowed' end as refresh_code,
             -- The owner page's latest check, read as keyword_owner() reads it (an
             -- http soft_404 defers to the latest rendered check). A new page
             -- may be proposed only over a confirmed absence (verdict missing).
             (select jsonb_build_object('verdict', x.verdict, 'method', x.method, 'checked_at', x.checked_at)
                from (select h.id, (h.method = 'http' and h.verdict = 'soft_404') as soft
                        from owner_page_checks h where h.client_id = c.id and h.url_norm = g.o->>'url'
                       order by h.checked_at desc, h.id desc limit 1) f
                cross join lateral (
                  select r.verdict, r.method, r.checked_at from owner_page_checks r
                   where r.client_id = c.id and r.url_norm = g.o->>'url'
                     and (r.id = f.id or (f.soft and r.method = 'rendered'))
                   order by (r.method = 'rendered') desc, r.checked_at desc, r.id desc limit 1) x) as page_check,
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
    select coalesce(jsonb_agg(jsonb_build_object(
             'keyword_id', j.id, 'keyword', j.keyword, 'program_id', prog.id,
             'relation', case when j.core_keyword_id = j.id then 'core' else 'child' end,
             'list_id', j.list_id, 'list_version', j.list_version, 'core_keyword_id', j.core_keyword_id,
             'service_id', j.service_id, 'intent', j.intent,
             'owner', jsonb_build_object('url', j.o->>'url', 'role', j.o->>'role', 'market_id', j.o->>'market_id',
                                         'market', j.o->>'market', 'problem_code', j.o->>'problem_code', 'problem', j.o->>'problem',
                                         'check', j.page_check),
             'purposes', jsonb_build_object('post', j.post_code, 'blog', j.blog_code, 'refresh', j.refresh_code),
             'geography', j.geography, 'places', coalesce(j.places, '[]'), 'structured_city', j.structured_city)
             order by (j.core_keyword_id <> j.id), j.id), '[]')
      into v_kw from judged j;
    v_keywords := v_keywords || v_kw;
  end loop;

  return jsonb_build_object(
    'schema', 'authority-core-v1',
    'client_id', c.id,
    'multi', v_multi,
    'exempt', core_keyword_exempt(c.id),
    'reference', jsonb_build_object('ok', v_geo, 'problem', v_geo_status->>'problem'),
    'programs', v_programs,
    'keywords', v_keywords,
    'active_keywords', (select count(*) from keywords k where k.client_id = c.id and k.is_active),
    'off_list', (select count(*) from keywords k where k.client_id = c.id and k.is_active
                   and not exists (select 1 from jsonb_array_elements(v_keywords) e where (e->>'keyword_id')::uuid = k.id)));
end $function$;
CREATE OR REPLACE FUNCTION public.core_places_in(p_text text, p_states text[] DEFAULT '{}'::text[], p_exclude text[] DEFAULT '{}'::text[])
 RETURNS TABLE(place text, state text, norm text, basis text, pos integer, words integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with w as (select string_to_array(core_place_norm(p_text), ' ') a),
  g as (
    select i, n, array_to_string(w.a[i:i + n - 1], ' ') gram, w.a
      from w, generate_series(1, coalesce(cardinality(w.a), 0)) i, generate_series(1, 5) n
     where i + n - 1 <= cardinality(w.a)),
  h as (
    select g.i, g.n, p.name, p.state, p.norm, p.population,
           case
             when g.a[g.i + g.n] = lower(p.state)
               or array_to_string(g.a[g.i + g.n : g.i + g.n + cardinality(string_to_array(s.name, ' ')) - 1], ' ') = s.name
               then 'state_named'
             when p.state = any(coalesce(p_states, '{}')) then 'program_state'
             when p.population >= 100000 then 'major_city'
           end as basis
      from g
      join place_names p on p.norm = g.gram
      join core_us_states() s on s.code = p.state
     where not (g.n = 1 and g.gram = any(coalesce(p_exclude, '{}')))),
  b as (
    select distinct on (h.i, h.n) h.* from h where h.basis is not null
     order by h.i, h.n, (h.basis = 'state_named') desc, (h.basis = 'program_state') desc, h.population desc, h.state)
  select b.name, b.state, b.norm, b.basis, b.i, b.n from b
   where not exists (select 1 from b o where (o.i, o.n) <> (b.i, b.n) and o.i <= b.i and o.i + o.n >= b.i + b.n)
   order by b.i
$function$;
CREATE OR REPLACE FUNCTION public.keyword_owner(p_client_id uuid, p_brand_workspace_id uuid, p_keyword_id uuid, p_purpose text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  k keywords; v services; ws client_brand_workspaces; pk keywords;
  v_multi boolean; v_prog uuid; v_site text; v_site_host text;
  v_eq uuid[]; v_raw text[]; v_cands text[]; v_owner text; v_display text;
  v_roles text[]; v_gid uuid; v_role text; chk owner_page_checks; mk client_service_markets; v_nmk int;
  v_held text; v_out jsonb;
  v_fail jsonb;
begin
  if p_purpose is not null and p_purpose not in ('post', 'blog', 'refresh', 'add') then
    raise exception 'Purpose is post, blog, refresh or add' using errcode = '22023';
  end if;
  select * into k from keywords where id = p_keyword_id and client_id = p_client_id;
  if k.id is null or not k.is_active then
    return jsonb_build_object('problem_code', 'keyword_unknown', 'problem', 'The keyword is inactive or not this client''s.');
  end if;
  v_multi := exists (select 1 from client_brand_workspaces x where x.client_id = p_client_id);
  if v_multi then
    v_prog := core_site_of_keyword(p_client_id, k.id);
    if v_prog is null then
      return jsonb_build_object('problem_code', 'program_unresolved', 'problem',
        'The keyword belongs to no single brand site: its service is on none, or its own page claims are on no single brand site.');
    end if;
    if p_brand_workspace_id is not null and p_brand_workspace_id is distinct from v_prog then
      return jsonb_build_object('problem_code', 'keyword_wrong_site', 'problem', 'The keyword belongs to another brand site.', 'program_id', v_prog);
    end if;
    select * into ws from client_brand_workspaces where id = v_prog;
    v_site := ws.website_url;
  else
    if p_brand_workspace_id is not null then
      return jsonb_build_object('problem_code', 'keyword_wrong_site', 'problem', 'A single-site client has no brand site program.');
    end if;
    select website_url into v_site from clients where id = p_client_id;
  end if;
  v_site_host := core_url_host(v_site);
  v_out := jsonb_build_object('program_id', v_prog, 'related_service_id', k.service_id);

  -- Held offerings: the keyword, its core parent, its related service.
  select * into pk from keywords where id = k.core_parent_keyword_id and client_id = p_client_id;
  v_held := coalesce(core_promotion_hold(p_client_id, v_prog, k.keyword, k.service_id, null),
                   core_promotion_hold(p_client_id, v_prog, pk.keyword, null, null));
  if v_held is not null then
    return v_out || jsonb_build_object('problem_code', 'promotion_held', 'problem', 'Promotion is held: ' || v_held || '.');
  end if;

  -- Related service: approved, same site.
  if k.service_id is not null then
    select * into v from services where id = k.service_id and client_id = p_client_id;
    if v.id is null or v.status::text <> 'approved' then
      return v_out || jsonb_build_object('problem_code', 'service_not_approved', 'problem', 'The keyword''s service is not approved.');
    end if;
    if v_multi and not (v.id = any(ws.service_ids)) then
      return v_out || jsonb_build_object('problem_code', 'service_wrong_site', 'problem', 'The keyword''s service belongs to another brand site.');
    end if;
  end if;

  -- Equivalent rows: same text, same client, same site program.
  select array_agg(e.id) into v_eq from keywords e
   where e.client_id = p_client_id and e.is_active and core_norm_kw(e.keyword) = core_norm_kw(k.keyword)
     and (e.id = k.id or not v_multi or core_site_of_keyword(p_client_id, e.id) is not distinct from v_prog);

  select array_agg(u) into v_raw from (
    select g.target_url as u from page_groups g
     where g.client_id = p_client_id and g.status = 'approved' and g.primary_keyword_id = any(v_eq) and nullif(btrim(g.target_url), '') is not null
    union all
    select e.target_url from keywords e where e.id = any(v_eq) and nullif(btrim(e.target_url), '') is not null
    union all
    select s.page_url from services s
     where s.client_id = p_client_id and s.status = 'approved' and s.primary_keyword_id = any(v_eq) and nullif(btrim(s.page_url), '') is not null
  ) x;
  if exists (select 1 from unnest(coalesce(v_raw, '{}')) u where core_norm_url(u, v_site) is null) then
    return v_out || jsonb_build_object('problem_code', 'target_page_invalid', 'problem',
      'A page claiming the keyword is not a URL: ' || (select string_agg(u, ', ') from unnest(v_raw) u where core_norm_url(u, v_site) is null) || '.');
  end if;
  select array_agg(distinct core_norm_url(u, v_site) order by core_norm_url(u, v_site)) into v_cands from unnest(coalesce(v_raw, '{}')) u;
  if cardinality(v_cands) > 1 then
    return v_out || jsonb_build_object('problem_code', 'keyword_owner_conflict', 'problem',
      'The keyword has competing owner pages: ' || array_to_string(v_cands, ', ') || '. Resolve ownership before drafting.');
  elsif cardinality(v_cands) = 1 then
    v_owner := v_cands[1];
  elsif v.id is not null and nullif(btrim(v.page_url), '') is not null and core_norm_url(v.page_url, v_site) is not null then
    v_owner := core_norm_url(v.page_url, v_site);
    v_out := v_out || jsonb_build_object('from_service', true);
  else
    return v_out || jsonb_build_object('problem_code', 'target_page_missing', 'problem',
      'No page claims the keyword and it has no related service page.');
  end if;
  v_out := v_out || jsonb_build_object('url', v_owner);

  if v_owner !~ '^https://' then
    return v_out || jsonb_build_object('problem_code', 'target_page_invalid', 'problem', v_owner || ' is not an https page.');
  end if;
  if v_site_host is null or core_url_host(v_owner) is distinct from v_site_host then
    return v_out || jsonb_build_object('problem_code', 'keyword_wrong_page', 'problem',
      v_owner || ' is not on ' || coalesce(case when v_multi then ws.name || '''s site ' else 'the client''s website ' end || v_site, 'the site') || '.');
  end if;

  -- Role: the approved page group(s) targeting the owner; else a published post.
  -- Roles, not raw page types: service and hub are both a service page.
  select array_agg(distinct case g.page_type::text when 'home' then 'home' when 'city' then 'city' when 'other' then 'brand' else 'service' end),
         (array_agg(g.id order by g.created_at, g.id))[1],
         (array_agg(g.target_url order by g.created_at, g.id))[1]
    into v_roles, v_gid, v_display
    from page_groups g
   where g.client_id = p_client_id and g.status = 'approved' and core_norm_url(g.target_url, v_site) = v_owner;
  if cardinality(v_roles) > 1 then
    return v_out || jsonb_build_object('problem_code', 'page_role_ambiguous', 'problem',
      'Approved page groups give ' || v_owner || ' different roles: ' || array_to_string(v_roles, ', ') || '.');
  elsif cardinality(v_roles) = 1 then
    v_role := v_roles[1];
  elsif exists (select 1 from content_posts cp where cp.client_id = p_client_id and cp.status::text = 'published'
                  and core_norm_url(cp.url, v_site) = v_owner) then
    v_role := 'blog';
    select cp.url into v_display from content_posts cp where cp.client_id = p_client_id and cp.status::text = 'published'
       and core_norm_url(cp.url, v_site) = v_owner order by cp.id limit 1;
  else
    return v_out || jsonb_build_object('problem_code', 'target_page_unapproved', 'problem', 'No approved page group targets ' || v_owner || '.');
  end if;
  v_display := case when v_display ~* '^https?://' then v_display else v_owner end;
  v_out := v_out || jsonb_build_object('role', v_role, 'page_group_id', v_gid, 'display_url', v_display);

  if v_role = 'service' and k.service_id is null and coalesce(k.intent, '') <> 'navigational' then
    return v_out || jsonb_build_object('problem_code', 'service_missing', 'problem',
      'A service page owns the keyword but the keyword names no related service.');
  end if;
  v_held := core_promotion_hold(p_client_id, v_prog, null, null, v_owner);
  if v_held is not null then
    return v_out || jsonb_build_object('problem_code', 'promotion_held', 'problem', 'The owner page promotes a held offering: ' || v_held || '.');
  end if;

  -- Live page: the latest check of the owner. Unchecked is not verified. An
  -- http soft_404 means the host answers every path alike (a single-page app),
  -- so it cannot judge the route: the latest rendered check decides then. A
  -- real 404 or redirect from http still wins over an older rendered check.
  if p_purpose is distinct from 'add' then
    select * into chk from owner_page_checks c where c.client_id = p_client_id and c.url_norm = v_owner
     order by c.checked_at desc, c.id desc limit 1;
    if chk.method = 'http' and chk.verdict = 'soft_404' then
      select * into chk from owner_page_checks c where c.client_id = p_client_id and c.url_norm = v_owner
         and (c.method = 'rendered' or c.id = chk.id)
       order by (c.method = 'rendered') desc, c.checked_at desc, c.id desc limit 1;
    end if;
    if chk.id is null then
      return v_out || jsonb_build_object('problem_code', 'page_not_verified', 'problem', v_owner || ' has not been checked live.');
    elsif chk.verdict <> 'live' then
      return v_out || jsonb_build_object('problem_code', 'target_page_missing', 'problem',
        v_owner || ' was ' || chk.verdict || ' when checked ' || to_char(chk.checked_at, 'YYYY-MM-DD') || coalesce(': ' || chk.detail, '') || '.');
    elsif chk.checked_at < now() - interval '45 days' then
      return v_out || jsonb_build_object('problem_code', 'page_not_verified', 'problem',
        v_owner || ' was last checked ' || to_char(chk.checked_at, 'YYYY-MM-DD') || '; check it again.');
    end if;
  end if;

  -- Market: explicit (market_id), else the one market of this site with the
  -- keyword's city name. A city page always needs one.
  if k.market_id is not null then
    select * into mk from client_service_markets m where m.id = k.market_id and m.client_id = p_client_id
       and (m.brand_workspace_id is null or m.brand_workspace_id is not distinct from v_prog);
    if mk.id is null then
      return v_out || jsonb_build_object('problem_code', 'market_unverified', 'problem', 'The keyword''s market is not a market of this site.');
    end if;
  elsif nullif(btrim(k.city), '') is not null then
    select count(*) into v_nmk from client_service_markets m where m.client_id = p_client_id
       and (m.brand_workspace_id is null or m.brand_workspace_id is not distinct from v_prog) and lower(btrim(m.city)) = lower(btrim(k.city));
    if v_nmk = 0 then
      return v_out || jsonb_build_object('problem_code', 'market_unverified', 'problem', btrim(k.city) || ' is not a recorded service market of this site.');
    elsif v_nmk > 1 then
      return v_out || jsonb_build_object('problem_code', 'market_ambiguous', 'problem',
        btrim(k.city) || ' names more than one recorded market; record the keyword''s market explicitly.');
    end if;
    select * into mk from client_service_markets m where m.client_id = p_client_id
       and (m.brand_workspace_id is null or m.brand_workspace_id is not distinct from v_prog) and lower(btrim(m.city)) = lower(btrim(k.city));
  end if;
  if mk.id is not null then
    v_out := v_out || jsonb_build_object('market_id', mk.id, 'market', mk.city || ', ' || mk.state);
    if mk.status <> 'approved' then
      return v_out || jsonb_build_object('problem_code', 'market_unverified', 'problem',
        mk.city || ', ' || mk.state || ' is ' || mk.status || ' (' || left(mk.source_ref, 160) || ').');
    end if;
  elsif v_role = 'city' then
    return v_out || jsonb_build_object('problem_code', 'market_unmapped', 'problem',
      'A city page owns the keyword; record the keyword''s market.');
  end if;

  if p_purpose is not null then
    if v_role = 'blog' and p_purpose = 'blog' then
      return v_out || jsonb_build_object('problem_code', 'keyword_already_owned', 'problem',
        'A published article already owns the keyword; refresh it instead of writing another.');
    elsif not core_owner_allows(v_role, p_purpose, k.intent) then
      return v_out || jsonb_build_object('problem_code', 'owner_role_not_allowed', 'problem',
        'A ' || v_role || ' page does not anchor a ' || p_purpose || ' for a ' || coalesce(k.intent, 'unlabelled') || ' keyword.');
    end if;
  end if;
  return v_out || jsonb_build_object('problem_code', null, 'problem', null);
end $function$;
