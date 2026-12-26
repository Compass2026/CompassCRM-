-- Keep the Core 50 decisions, RLS and signatures intact. PostgreSQL can
-- reorder boolean predicates and inline subqueries. Make the small candidate
-- sets explicit before resolving brand ownership or reading the gazetteer.
do $tune$
declare
  patch record;
  src text;
begin
  for patch in select * from (values
    ('public.keyword_owner(uuid,uuid,uuid,text)'::regprocedure,
$old$  select array_agg(e.id) into v_eq from keywords e
   where e.client_id = p_client_id and e.is_active and core_norm_kw(e.keyword) = core_norm_kw(k.keyword)
     and (e.id = k.id or not v_multi or core_site_of_keyword(p_client_id, e.id) is not distinct from v_prog);$old$,
$new$  with same_text as materialized (
    select e.id from keywords e
     where e.client_id = p_client_id and e.is_active and core_norm_kw(e.keyword) = core_norm_kw(k.keyword)
  )
  select array_agg(e.id) into v_eq from same_text e
   where e.id = k.id or not v_multi or core_site_of_keyword(p_client_id, e.id) is not distinct from v_prog;$new$),
    ('public.core_places_in(text,text[],text[])'::regprocedure,
     'with w as (select string_to_array(core_place_norm(p_text)',
     'with w as materialized (select string_to_array(core_place_norm(p_text)'),
    -- Compute the normalized phrase once so the join can use the primary
    -- key without pushing text expressions through row security.
    ('public.core_places_in(text,text[],text[])'::regprocedure,
     'g as (', 'g as materialized ('),
    -- Keep the index probe parameterized even before ANALYZE on a fresh
    -- seed. OFFSET 0 prevents flattening into a full-table hash join.
    ('public.core_places_in(text,text[],text[])'::regprocedure,
     'join place_names p on p.norm = g.gram',
     'cross join lateral (select pn.* from place_names pn where pn.norm = g.gram offset 0) p'),
    ('public.authority_core_scope(uuid)'::regprocedure,
     'geo as (', 'geo as materialized (')
  ) as patches(fn, before_text, after_text)
  loop
    src := pg_get_functiondef(patch.fn);
    if cardinality(string_to_array(src, patch.before_text)) <> 2 then
      raise exception 'Unexpected lookup definition for %', patch.fn;
    end if;
    execute replace(src, patch.before_text, patch.after_text);
  end loop;
end
$tune$;

-- Small text lookups run hundreds of times per assessment. Avoid compiling
-- a large plan on each call. Restore the caller's JIT setting on return.
alter function public.core_places_in(text,text[],text[]) set jit = off;
