-- V3 accepts weekday social slots only. When several brands share a
-- location, preserve all site targets and let capacity checks flag excess.
-- Never claim more capacity or move work onto a weekend. Keep v2 unchanged.
do $listing$
declare
  planner text := pg_get_functiondef('public.plan_delivery_week(uuid,date)'::regprocedure);
  report text := pg_get_functiondef('public.delivery_week_report(uuid,date,date,date)'::regprocedure);
  day_check constant text := 'continue when w + j - 1 < first_day;';
  cap constant text := '(g.std).gbp_daily_location_cap as cap,';
  cells constant text := 'max(r.cap) * max(r.nloc) * 7';
begin
  if to_regprocedure('public.authority_format_for(text,date)') is null
     or cardinality(string_to_array(planner,day_check)) <> 3
     or cardinality(string_to_array(report,cap)) <> 2
     or cardinality(string_to_array(report,cells)) <> 2 then
    raise exception 'Inspect weekly placement and reporting before changing shared listing capacity';
  end if;
  -- Apply to both the free-cell search and the overflow placement. Never
  -- compete with another reserved day for the same site and social channel.
  execute replace(planner,day_check,$day$continue when w + j - 1 < first_day
              or (std.version = 3 and dk in ('facebook_posts','gbp_posts')
                  and (j > 5 or ucount[(u - 1) * 7 + j] > 0));$day$);
  report := replace(report,cap,cap || ' case when (g.std).version = 3 then 5 else 7 end as posting_days,');
  execute replace(report,cells,'max(r.cap) * max(r.nloc) * max(r.posting_days)');
end $listing$;
