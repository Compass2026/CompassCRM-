begin;
insert into public.clients(id,name) values ('90000000-0000-4000-a000-000000000001','Grid Test');
insert into public.locations(id,client_id,name) values ('90000000-0000-4000-a000-000000000002','90000000-0000-4000-a000-000000000001','Home');
insert into public.keywords(id,client_id,keyword) values ('90000000-0000-4000-a000-000000000003','90000000-0000-4000-a000-000000000001','roofer');
insert into public.grid_configs(id,location_id) values ('90000000-0000-4000-a000-000000000004','90000000-0000-4000-a000-000000000002');
insert into public.map_grid_profiles(id,client_id,grid_config_id,label,target_place_id,points,keywords,enabled)
values ('90000000-0000-4000-a000-000000000005','90000000-0000-4000-a000-000000000001','90000000-0000-4000-a000-000000000004','test','ChIJtestplace','[{"lat":38,"lng":-90},{"lat":38.1,"lng":-90}]','[{"id":"90000000-0000-4000-a000-000000000003","keyword":"roofer"}]',true);

do $$
declare profile uuid:='90000000-0000-4000-a000-000000000005';
  r uuid; ids uuid[]; lease timestamptz:=clock_timestamp()+interval '10 minutes'; permit jsonb; b uuid; r2 uuid; ids2 uuid[];
begin
  r:=public.map_grid_start(profile,'fixture-one');
  update public.map_grid_runs set lease_until=lease where id=r;
  update public.map_grid_checks set state='posting' where run_id=r;
  select array_agg(id order by id) into ids from public.map_grid_checks where run_id=r;
  if public.map_grid_authorize_post(r,lease,ids)->>'reason'<>'disabled' then raise exception 'enabled by default'; end if;
  if exists(select 1 from public.map_grid_post_batches) then raise exception 'disabled reservation'; end if;
  update public.map_grid_post_gate set enabled=true,daily_checks=2,weekly_checks=4,daily_usd=0.006,weekly_usd=0.012;
  if public.map_grid_authorize_post(r,lease,ids)->>'reason'<>'profile_not_approved' then raise exception 'unapproved profile allowed'; end if;
  update public.map_grid_post_gate set approved_profiles=array[profile];
  if public.map_grid_authorize_post(r,lease-interval '1 second',ids)->>'reason'<>'lease_lost' then raise exception 'stale lease allowed'; end if;
  permit:=public.map_grid_authorize_post(r,lease,ids);
  if permit->>'allowed'<>'true' then raise exception 'eligible permit refused %',permit; end if;
  b:=(permit->>'batch_id')::uuid;
  if public.map_grid_authorize_post(r,lease,ids)->>'reason'<>'busy' then raise exception 'two active paid reservations'; end if;
  begin
    perform public.map_grid_finish_post(b,jsonb_build_array(jsonb_build_object('id',ids[1],'state','queued','task_id','bad','cost',0.0006)));
    raise exception 'partial receipt accepted';
  exception when raise_exception then if sqlerrm='partial receipt accepted' then raise; end if; end;
  if (select state from public.map_grid_post_batches where id=b)<>'reserved' then raise exception 'lost receipt released reservation'; end if;
  perform public.map_grid_finish_post(b,(select jsonb_agg(jsonb_build_object('id',x,'state','queued','task_id',x::text,'cost',0.0006,'error',null)) from unnest(ids) x));
  if (select count(*) from public.map_grid_checks where run_id=r and state='queued' and task_id is not null)<>2 then raise exception 'accepted receipt not persisted'; end if;
  -- Later key is allowed to plan but cannot post against daily allowance.
  update public.map_grid_runs set status='complete',started_at=now()-interval '2 hours' where id=r;
  r2:=public.map_grid_start(profile,'fixture-two');
  update public.map_grid_runs set lease_until=lease where id=r2;
  update public.map_grid_checks set state='posting' where run_id=r2;
  select array_agg(id order by id) into ids2 from public.map_grid_checks where run_id=r2;
  if public.map_grid_authorize_post(r2,lease,ids2)->>'reason'<>'budget_cap' then raise exception 'daily cap bypassed'; end if;
  update public.map_grid_post_gate set daily_checks=4,weekly_checks=4,daily_usd=0.006,weekly_usd=0.012;
  if public.map_grid_authorize_post(r2,lease,ids2)->>'reason'<>'budget_cap' then raise exception 'USD cap bypassed'; end if;
  update public.map_grid_post_gate set daily_checks=4,daily_usd=0.012,weekly_checks=4,weekly_usd=0.012;
  -- Simulate unresolved history from an earlier completed run. An earlier
  -- week cannot be bypassed by changing the request key.
  update public.map_grid_checks set state='unknown' where id=ids[1];
  if public.map_grid_authorize_post(r2,lease,ids2)->>'reason'<>'historical_unknown' then raise exception 'past unknown bypassed'; end if;
  update public.map_grid_checks set state='posting' where id=ids[1]; -- synthetic fixture only
  if public.map_grid_authorize_post(r2,lease,ids2)->>'reason'<>'historical_unknown' then raise exception 'stale legacy posting bypassed'; end if;
  update public.map_grid_checks set state='queued' where id=ids[1]; -- synthetic fixture only
  permit:=public.map_grid_authorize_post(r2,lease,ids2); b:=(permit->>'batch_id')::uuid;
  perform public.map_grid_finish_post(b,jsonb_build_array(
    jsonb_build_object('id',ids2[1],'state','unknown','task_id',null,'cost',0,'error','fixture ambiguity'),
    jsonb_build_object('id',ids2[2],'state','queued','task_id','unique-fixture','cost',0.0006,'error',null)));
  if public.map_grid_post_status(profile)->>'reason'<>'circuit_open' then raise exception 'circuit did not stop'; end if;
  if (select state from public.map_grid_checks where id=ids2[1])<>'unknown' then raise exception 'ambiguity erased'; end if;
  if (select task_id from public.map_grid_checks where id=ids2[2])<>'unique-fixture' then raise exception 'partial success lost'; end if;
  if has_function_privilege('authenticated','public.map_grid_authorize_post(uuid,timestamptz,uuid[])','execute')
    or has_function_privilege('anon','public.map_grid_finish_post(uuid,jsonb)','execute')
    or not has_function_privilege('service_role','public.map_grid_authorize_post(uuid,timestamptz,uuid[])','execute')
    or has_table_privilege('service_role','public.map_grid_post_gate','update')
    then raise exception 'gate permissions incorrect'; end if;
  raise notice 'Grid post fence candidate passed';
end $$;
rollback;
