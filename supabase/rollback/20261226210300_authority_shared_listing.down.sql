-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('delivery_week_report(uuid,date,date,date)','5816e5eee2c7f5e94463213131b9f800'),
  ('plan_delivery_week(uuid,date)','f92f6ed36e20c042d963e9705f282e47')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
CREATE OR REPLACE FUNCTION public.delivery_week_report(p_client_id uuid DEFAULT NULL::uuid, p_from date DEFAULT NULL::date, p_through date DEFAULT NULL::date, p_preview_week date DEFAULT NULL::date)
 RETURNS TABLE(client_id uuid, unit_kind text, brand_workspace_id uuid, unit_name text, week_start date, deliverable text, standard text, target integer, credited integer, published integer, open_slots integer, v1_retiring integer, v1_retired integer, over_capacity integer, gbp_overflow integer, remaining integer, over_target integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with rng as (
    select delivery_week_start(coalesce(p_from, delivery_today())) as w0,
           delivery_week_start(coalesce(p_through, coalesce(p_from, delivery_today()) + 35)) as w1
  ),
  cl as (
    select c.id as client_id, c.name,
           coalesce(client_weekly_first_week(c.id), delivery_next_monday(p_preview_week)) as first_week,
           client_weekly_first_week(c.id) is not null as adopted,
           (select s from delivery_standards s where s.cadence = 'weekly' order by s.version desc limit 1) as latest,
           cardinality(delivery_gbp_locations(c.id)) as nloc
    from clients c
    where (p_client_id is null or c.id = p_client_id)
      and (exists (select 1 from client_delivery_standards d where d.client_id = c.id)
           or exists (select 1 from client_weekly_delivery_standards d where d.client_id = c.id))
  ),
  weeks as (select x::date as w from rng, generate_series(rng.w0, rng.w1, interval '7 days') x),
  units as (
    select cl.client_id, 'brand'::text as unit_kind, ws.id as bid, ws.name as unit_name from cl join client_brand_workspaces ws on ws.client_id = cl.client_id
    union all
    select cl.client_id, 'client', null::uuid, cl.name from cl
     where not exists (select 1 from client_brand_workspaces ws where ws.client_id = cl.client_id)
    union all
    select cl.client_id, 'unattributed', null::uuid, 'Unattributed' from cl
     where exists (select 1 from client_brand_workspaces ws where ws.client_id = cl.client_id)
  ),
  items as (
    select x.*, cl.first_week,
           x.kind = 'slot' and not x.retired and not x.done and delivery_v1_slot_retirable(x.plan_item_id, cl.first_week) as retiring
    from cl cross join rng cross join lateral delivery_items(cl.client_id, rng.w0, rng.w1 + 6) x
  ),
  grid as (
    select u.*, wk.w, dk.deliverable, cl.first_week, cl.adopted, cl.nloc,
           case when cl.first_week is null or wk.w < cl.first_week then null
                when cl.adopted then client_weekly_delivery_standard(u.client_id, wk.w)
                else cl.latest end as std
    from units u join cl on cl.client_id = u.client_id cross join weeks wk
    cross join (values ('blog_posts'), ('facebook_posts'), ('gbp_posts')) dk(deliverable)
  ),
  rows as (
    select g.client_id, g.unit_kind, g.bid, g.unit_name, g.w, g.deliverable, g.nloc,
           case when g.first_week is null then 'monthly' when g.w < g.first_week then 'before weekly'
                when g.adopted then 'weekly v' || (g.std).version else 'preview v' || (g.std).version end as standard,
           case when g.unit_kind = 'unattributed' or g.std is null then 0
                else case g.deliverable when 'blog_posts' then (g.std).blog_posts when 'facebook_posts' then (g.std).facebook_posts
                                        else (g.std).gbp_posts end end as target,
           (g.std).gbp_daily_location_cap as cap,
           count(*) filter (where not i.retired and (i.kind <> 'slot' or i.done))::int as credited,
           count(*) filter (where i.done)::int as published,
           count(*) filter (where i.kind = 'slot' and not i.done and not i.retired and not i.retiring)::int as open_slots,
           count(*) filter (where i.retiring)::int as v1_retiring,
           count(*) filter (where i.retired)::int as v1_retired,
           count(*) filter (where i.kind = 'slot' and g.adopted and not i.retired
                                and gbp_slot_capacity_problem(i.plan_item_id,
                                      coalesce(i.social_account_id, case when g.nloc = 1 then (delivery_gbp_locations(g.client_id))[1] end)) is not null)::int as over_capacity
    from grid g
    left join items i on i.client_id = g.client_id and i.week_start = g.w and i.deliverable = g.deliverable
      and i.unit_kind = g.unit_kind and i.brand_workspace_id is not distinct from g.bid
    group by g.client_id, g.unit_kind, g.bid, g.unit_name, g.w, g.deliverable, g.nloc, g.first_week, g.adopted, g.std
  ),
  gbp as (
    -- Free (location, day) cells of the client-week after its kept posts and
    -- slots, against every site's remaining GBP need.
    select r.client_id, r.w,
           greatest(0, sum(greatest(r.target - r.credited - r.open_slots, 0))
                       - greatest(0, max(r.cap) * max(r.nloc) * 7 - sum(r.credited + r.open_slots)))::int as overflow
    from rows r where r.deliverable = 'gbp_posts' and r.cap is not null and r.nloc > 0
    group by r.client_id, r.w
  )
  select r.client_id, r.unit_kind, r.bid, r.unit_name, r.w, r.deliverable, r.standard, r.target, r.credited, r.published,
         r.open_slots, r.v1_retiring, r.v1_retired, r.over_capacity,
         case when r.deliverable = 'gbp_posts' then g.overflow end,
         greatest(r.target - r.credited - r.open_slots, 0), greatest(r.credited + r.open_slots - r.target, 0)
  from rows r left join gbp g on g.client_id = r.client_id and g.w = r.w
  order by r.client_id, case r.unit_kind when 'unattributed' then 1 else 0 end, r.unit_name, r.w, r.deliverable
$function$;
CREATE OR REPLACE FUNCTION public.plan_delivery_week(p_client_id uuid, p_week date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  today date := delivery_today();
  w date := delivery_week_start(coalesce(p_week, delivery_today()));
  first_day date;
  first_week date := client_weekly_first_week(p_client_id);
  std delivery_standards;
  multi boolean;
  units uuid[]; names text[]; nu int; rot int;
  locs uuid[]; nl int; cap int;
  dk text; n int; label text; v_deliv text; v_channel social_platform; v_purpose text;
  room int[]; ucount int[]; occ int[]; lload int[];
  u int; r int; k int; k2 int; j int; best_d int; best_l int; best_key numeric; key numeric;
  existing int; later int; dayroom int; nxt int; made int := 0; got int; d date;
begin
  if p_client_id is null then raise exception 'Choose a client' using errcode = '22023'; end if;
  std := client_weekly_delivery_standard(p_client_id, w);
  if std.id is null then return 0; end if;
  first_day := greatest(w, today);
  if first_day > w + 6 then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('delivery-plan:' || p_client_id::text || ':' || w::text, 0));

  -- Retire the unattached v1 slots the weekly standard supersedes.
  update content_plan_items i
     set retired_at = now(), retired_hold = i.hold, retired_hold_reason = i.hold_reason, hold = 'blocked',
         hold_reason = left('Retired: superseded by weekly delivery standard v' || std.version || ' from the week of '
                            || to_char(first_week, 'Mon FMDD, YYYY') || '. Kept as history; nothing was attached.', 500)
   where i.client_id = p_client_id and delivery_v1_slot_retirable(i.id, first_week);

  multi := exists (select 1 from client_brand_workspaces where client_id = p_client_id);
  if multi then
    select array_agg(x.id order by x.name, x.id), array_agg(x.name order by x.name, x.id) into units, names
      from client_brand_workspaces x where x.client_id = p_client_id;
  else
    units := array[null::uuid]; names := array[(select name from clients where id = p_client_id)];
  end if;
  nu := cardinality(units);
  rot := (extract(week from w)::int) % nu;   -- rotate who goes first, week by week

  for dk in select unnest(array['blog_posts', 'facebook_posts', 'gbp_posts']) loop
    n := case dk when 'blog_posts' then std.blog_posts when 'facebook_posts' then std.facebook_posts else std.gbp_posts end;
    continue when coalesce(n, 0) = 0;
    v_deliv := case dk when 'blog_posts' then 'blog' when 'facebook_posts' then 'social' else 'gbp' end;
    v_channel := case dk when 'facebook_posts' then 'facebook'::social_platform when 'gbp_posts' then 'google_business'::social_platform end;
    v_purpose := case dk when 'gbp_posts' then 'service' else 'educational' end;
    label := case dk when 'blog_posts' then 'Blog' when 'facebook_posts' then 'Facebook post' else 'Business Profile post' end;
    select sum(delivery_daily_target(n, x::date))::int into dayroom from generate_series(first_day, w + 6, interval '1 day') x;

    -- Each site's items per weekday (index 1..7 = Mon..Sun), then its room:
    -- the week's target less everything dated in the week, and the target of
    -- the days left less what is already dated on them. A rerun later in the
    -- week therefore opens nothing the first run did not, and a day that has
    -- passed is never made up.
    room := array_fill(0, array[nu]); ucount := array_fill(0, array[nu * 7]);
    for u in 1..nu loop
      for j in 1..7 loop
        ucount[(u - 1) * 7 + j] := (select count(*) from delivery_items(p_client_id, w + j - 1, w + j - 1) x
          where x.deliverable = dk and not x.retired and x.brand_workspace_id is not distinct from units[u]
            and x.unit_kind <> 'unattributed');
      end loop;
      select count(*) into existing from delivery_items(p_client_id, w, w + 6) x
       where x.deliverable = dk and not x.retired and x.brand_workspace_id is not distinct from units[u]
         and x.unit_kind <> 'unattributed';
      later := 0;
      for j in (first_day - w + 1)..7 loop later := later + ucount[(u - 1) * 7 + j]; end loop;
      room[u] := greatest(0, least(n - existing, dayroom - later));
    end loop;
    continue when (select coalesce(sum(v), 0) from unnest(room) v) = 0;

    -- GBP cells: (location, day) occupancy from posts and open slots.
    if dk = 'gbp_posts' then
      locs := delivery_gbp_locations(p_client_id); nl := cardinality(locs); cap := std.gbp_daily_location_cap;
      if nl = 0 then locs := array[null::uuid]; nl := 1; cap := null; end if;
      occ := array_fill(0, array[nl * 7]); lload := array_fill(0, array[nl]);
      for k in 1..nl loop
        for j in 1..7 loop
          occ[(k - 1) * 7 + j] := (select count(*) from delivery_items(p_client_id, w + j - 1, w + j - 1) x
            where x.deliverable = 'gbp_posts' and not x.retired and not x.blocked
              and coalesce(x.social_account_id, case when nl = 1 then locs[1] end) is not distinct from locs[k]);
          lload[k] := lload[k] + occ[(k - 1) * 7 + j];
        end loop;
      end loop;
    end if;

    -- Round-robin: round r gives each site (rotated order) its r-th slot.
    for r in 1..(select max(v) from unnest(room) v) loop
      for k in 0..nu - 1 loop
        u := ((k + rot) % nu) + 1;
        continue when room[u] < r;
        best_d := null; best_l := 1; best_key := null;
        if dk = 'gbp_posts' then
          -- A free cell: the site's least-used day, standard-day order, then
          -- the least-loaded location.
          for j in 1..7 loop
            continue when w + j - 1 < first_day;
            for k2 in 1..nl loop
              continue when cap is not null and occ[(k2 - 1) * 7 + j] >= cap;
              key := ucount[(u - 1) * 7 + j] * 10000 + delivery_day_rank(w + j - 1) * 100
                     + lload[k2] * 10 + ((k2 - 1 + extract(week from w)::int) % nl);
              if best_key is null or key < best_key then best_key := key; best_d := j; best_l := k2; end if;
            end loop;
          end loop;
        end if;
        if best_d is null then
          -- Blogs and Facebook posts, or a GBP slot with no free cell (over
          -- capacity): the site's least-used day in standard-day order.
          for j in 1..7 loop
            continue when w + j - 1 < first_day;
            key := ucount[(u - 1) * 7 + j] * 10000 + delivery_day_rank(w + j - 1) * 100;
            if best_key is null or key < best_key then best_key := key; best_d := j; end if;
          end loop;
          if dk = 'gbp_posts' then
            best_l := 1;
            for k2 in 2..nl loop
              if lload[k2] < lload[best_l] then best_l := k2; end if;
            end loop;
          end if;
        end if;
        d := w + best_d - 1;
        select coalesce(max(standard_week_seq), 0) + 1 into nxt from content_plan_items c
         where c.client_id = p_client_id and c.brand_workspace_id is not distinct from units[u]
           and c.standard_key = dk and c.standard_week = w;
        insert into content_plan_items (client_id, week_start, deliverable, channel, purpose, topic, planned_date, notes,
                                        brand_workspace_id, standard_key, standard_month, standard_week, standard_week_seq, gbp_location_id)
        values (p_client_id, w, v_deliv, v_channel, v_purpose,
                left(label || ' · ' || names[u] || ' · week of ' || to_char(w, 'Mon FMDD, YYYY'), 200), d,
                'Opened by the weekly delivery standard (v' || std.version || '). Set the topic, intent, service and keyword before drafting.',
                units[u], dk, date_trunc('month', d)::date, w, nxt,
                case when dk = 'gbp_posts' then locs[best_l] end)
        on conflict do nothing;
        get diagnostics got = row_count;
        made := made + got;
        ucount[(u - 1) * 7 + best_d] := ucount[(u - 1) * 7 + best_d] + 1;
        if dk = 'gbp_posts' then
          occ[(best_l - 1) * 7 + best_d] := occ[(best_l - 1) * 7 + best_d] + 1;
          lload[best_l] := lload[best_l] + 1;
        end if;
      end loop;
    end loop;
  end loop;
  return made;
end $function$;
