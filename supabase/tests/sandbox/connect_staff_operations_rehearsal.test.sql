-- Full replay only, after connect_sales_team_rehearsal.test.sql.
\set ON_ERROR_STOP on
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000001"}',false);
do $$declare c uuid:='00000000-0000-4000-b001-0000000000ca';lead uuid;r jsonb;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 r:=public.connect_product_staff_detail(c,lead);
 if r->>'role'<>'manager' or r->>'assignment_revision'<>'3' then raise exception 'wrong manager detail';end if;
 perform public.connect_product_assign_lead(c,lead,'00000000-0000-4000-c002-000000000002',3,gen_random_uuid());
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000002"}',false);
do $$
declare c uuid:='00000000-0000-4000-b001-0000000000ca';lead uuid;other_lead uuid;r jsonb;d jsonb;rev integer;changed timestamptz;
 note_req uuid:='00000000-0000-4000-d004-000000000001';
 follow_req uuid:='00000000-0000-4000-d004-000000000002';
 sale_req uuid:='00000000-0000-4000-d004-000000000003';
 outcome date;
begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 select (v->>'inquiry_id')::uuid into other_lead from baseline_replay.saved where k='b';
 d:=public.connect_product_staff_detail(c,lead);
 if d->>'role'<>'rep' or d->>'assignment_revision'<>'4' or not (d?'message') then raise exception 'assigned detail wrong';end if;
 begin perform public.connect_product_staff_detail(c,other_lead);raise exception 'foreign inquiry detail leaked';exception when insufficient_privilege then null;end;
 begin perform public.connect_product_staff_detail('00000000-0000-4000-b001-0000000000cb',other_lead);raise exception 'foreign tenant detail leaked';exception when insufficient_privilege then null;end;
 begin perform public.connect_product_staff_add_note(c,lead,3,gen_random_uuid(),'Stale assignment');raise exception 'stale note accepted';exception when serialization_failure then null;end;
 begin perform public.crm_inquiry_add_note(lead,'Old broad note');raise exception 'staff inherited old portal note write';exception when insufficient_privilege then null;end;
 r:=public.connect_product_staff_add_note(c,lead,4,note_req,'Fictional rep working note');
 if r->>'duplicate'<>'false' then raise exception 'note receipt wrong';end if;
 r:=public.connect_product_staff_add_note(c,lead,4,note_req,'Fictional rep working note');
 if r->>'duplicate'<>'true' then raise exception 'duplicate note not recognized';end if;
 begin perform public.connect_product_staff_add_note(c,lead,4,note_req,'Changed body');raise exception 'note request payload changed';exception when serialization_failure then null;end;
 d:=public.connect_product_staff_detail(c,lead);
 if not exists(select 1 from jsonb_array_elements(d->'notes') n where n->>'body'='Fictional rep working note' and n->>'author_kind'='staff') then raise exception 'note not returned';end if;
 -- Finish the previous canonical active follow-up, even though the lead had
 -- been closed in the old portal workflow.
 rev:=(d->'followup'->>'revision')::integer;
 r:=public.connect_product_staff_followup(c,lead,4,follow_req,rev,'completed',null,null);
 if r->>'duplicate'<>'false' then raise exception 'completion receipt wrong';end if;
 r:=public.connect_product_staff_followup(c,lead,4,follow_req,rev,'completed',null,null);
 if r->>'duplicate'<>'true' then raise exception 'completion repeated';end if;
 begin perform public.connect_product_staff_followup(c,lead,4,follow_req,rev,'rescheduled',current_date,'Changed follow-up');
  raise exception 'follow-up changed payload accepted';exception when serialization_failure then null;end;
 d:=public.connect_product_staff_detail(c,lead);
 if d->'followup'->>'action'<>'completed' then raise exception 'completion not persisted';end if;
 -- A rep may complete follow-up but cannot rewrite even its own or another
 -- actor's already closed outcome. Forging the narrow context GUC does not
 -- grant direct canonical table mutation.
 rev:=(d->'sale'->>'revision')::integer;
 changed:=(d->>'status_changed_at')::timestamptz;
 begin perform public.connect_product_staff_sale(c,lead,4,sale_req,rev,d->>'status',changed,'estimate',480000,null,null,null,false);
  raise exception 'rep reclassified previous portal outcome';exception when insufficient_privilege then null;end;
 perform set_config('compass.staff_note_or_sale_write','on',true);
 begin
  insert into public.inquiry_notes(client_id,inquiry_id,body,author_kind,author_name,author_staff_member_id,staff_request_id,staff_assignment_revision)
   values(c,lead,'Forged direct note','staff','Fictional Rep One','00000000-0000-4000-c002-000000000002',gen_random_uuid(),4);
  raise exception 'staff acquired table note insert';exception when insufficient_privilege then null;end;
 begin
  update public.inquiries set status='new',status_changed_at=now() where client_id=c and id=lead;
  raise exception 'staff acquired table status update';exception when insufficient_privilege then null;end;
 perform set_config('compass.staff_note_or_sale_write','',true);
end $$;
-- Manager intentionally corrects the previous portal close as an estimate;
-- audit shows this manager, not the assigned rep, changed the historical sale.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000001"}',false);
do $$declare c uuid:='00000000-0000-4000-b001-0000000000ca';lead uuid;d jsonb;r jsonb;
 rev integer;changed timestamptz;req uuid:='00000000-0000-4000-d004-000000000003';begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 d:=public.connect_product_staff_detail(c,lead);
 rev:=(d->'sale'->>'revision')::integer;changed:=(d->>'status_changed_at')::timestamptz;
 r:=public.connect_product_staff_sale(c,lead,4,req,rev,d->>'status',changed,'estimate',480000,null,null,null,false);
 if r->>'duplicate'<>'false' then raise exception 'manager correction wrong';end if;
 r:=public.connect_product_staff_sale(c,lead,4,req,rev,d->>'status',changed,'estimate',480000,null,null,null,false);
 if r->>'duplicate'<>'true' then raise exception 'manager correction replay duplicated';end if;
 begin perform public.connect_product_staff_sale(c,lead,4,req,rev,d->>'status',changed,'estimate',490000,null,null,null,false);
  raise exception 'manager correction retry accepted changed payload';exception when serialization_failure then null;end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000002"}',false);
do $$declare c uuid:='00000000-0000-4000-b001-0000000000ca';lead uuid;d jsonb;r jsonb;
 rev integer;changed timestamptz;outcome date;req uuid:='00000000-0000-4000-d004-000000000004';begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 d:=public.connect_product_staff_detail(c,lead);
 if d->>'status'<>'contacted' or d->'sale'->>'stage'<>'estimate' then raise exception 'estimate canonical transition wrong';end if;
 rev:=(d->'followup'->>'revision')::integer;
 r:=public.connect_product_staff_followup(c,lead,4,gen_random_uuid(),rev,'scheduled',current_date+1,'Call fictional customer');
 if r->>'duplicate'<>'false' then raise exception 'follow-up scheduling failed';end if;
 begin perform public.connect_product_staff_followup(c,lead,4,gen_random_uuid(),rev,'scheduled',current_date+2,'Stale schedule');
  raise exception 'stale follow-up accepted';exception when serialization_failure then null;end;
 d:=public.connect_product_staff_detail(c,lead);rev:=(d->'sale'->>'revision')::integer;changed:=(d->>'status_changed_at')::timestamptz;
 outcome:=((d->>'received_at')::timestamptz at time zone (d->>'time_zone'))::date;
 begin perform public.connect_product_staff_sale(c,lead,4,gen_random_uuid(),rev,d->>'status',changed,'won',480000,480000,null,outcome,true);
  raise exception 'rep bypassed duplicate review';exception when insufficient_privilege then null;end;
 r:=public.connect_product_staff_sale(c,lead,4,req,rev,d->>'status',changed,'won',480000,480000,null,outcome,false);
 if r->>'duplicate'<>'false' then raise exception 'rep outcome receipt wrong';end if;
 r:=public.connect_product_staff_sale(c,lead,4,req,rev,d->>'status',changed,'won',480000,480000,null,outcome,false);
 if r->>'duplicate'<>'true' then raise exception 'exact saved rep close was not idempotent';end if;
 begin perform public.connect_product_staff_sale(c,lead,4,req,rev,d->>'status',changed,'won',480000,490000,null,outcome,false);
  raise exception 'rep close request changed';exception when serialization_failure then null;end;
 d:=public.connect_product_staff_detail(c,lead);
 if d->>'status'<>'closed' or d->'sale'->>'stage'<>'won' or d->'sale'->>'agreed'<>'480000' then raise exception 'staff booked sale not persisted';end if;
 begin perform public.connect_product_staff_sale(c,lead,4,gen_random_uuid(),(d->'sale'->>'revision')::integer,d->>'status',(d->>'status_changed_at')::timestamptz,'new',null,null,null,null,false);
  raise exception 'rep reopened own close';exception when insufficient_privilege then null;end;
 if exists(select 1 from public.portal_inquiries) then raise exception 'staff got legacy portal access';end if;
 begin perform public.crm_connect_followup(lead,0,'scheduled',current_date+1,'Old RPC');raise exception 'staff got old followup';exception when insufficient_privilege then null;end;
end $$;
-- A second unassigned/inactive rep and a foreign manager cannot read or write.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000004"}',false);
do $$declare c uuid:='00000000-0000-4000-b001-0000000000ca';lead uuid;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 begin perform public.connect_product_staff_add_note(c,lead,4,gen_random_uuid(),'Foreign write');raise exception 'foreign note accepted';exception when insufficient_privilege then null;end;
 begin perform public.connect_product_staff_followup(c,lead,4,gen_random_uuid(),0,'scheduled',current_date,'Foreign write');raise exception 'foreign followup accepted';exception when insufficient_privilege then null;end;
 begin perform public.connect_product_staff_sale(c,lead,4,gen_random_uuid(),0,'closed',null,'new',null,null,null,null,false);raise exception 'foreign sale accepted';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000001"}',false);
do $$declare c uuid:='00000000-0000-4000-b001-0000000000ca';lead uuid;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 perform public.connect_product_assign_lead(c,lead,null,4,gen_random_uuid());
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000002"}',false);
do $$declare c uuid:='00000000-0000-4000-b001-0000000000ca';lead uuid;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 begin perform public.connect_product_staff_detail(c,lead);raise exception 'old assignee retained detail';exception when insufficient_privilege then null;end;
 begin perform public.connect_product_staff_add_note(c,lead,4,'00000000-0000-4000-d004-000000000001','Fictional rep working note');raise exception 'old assignee retained exact retry';exception when insufficient_privilege then null;end;
end $$;
-- Existing portal owner still sees one canonical history. Old portal RPC
-- remains functional with newly nullable/distinct staff actor columns; rollback
-- the explicit compatibility correction so staff attribution assertions stay exact.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a001-0000000000ca"}',false);
do $$declare lead uuid;x record;rev integer;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 if not exists(select 1 from public.portal_inquiry_notes where inquiry_id=lead and body='Fictional rep working note' and author_kind='staff')
 then raise exception 'legacy portal lost canonical staff history';end if;
 select i.status,i.status_changed_at,i.connect_sale into x from public.portal_inquiries i where id=lead;
 if x.connect_sale->>'stage'<>'won' or x.connect_sale->>'agreed'<>'480000' then raise exception 'legacy portal lost current staff outcome';end if;
 begin
  rev:=public.crm_connect_sale(lead,(x.connect_sale->>'revision')::integer,x.status,x.status_changed_at,'won',480000,480000,null,(x.connect_sale->>'outcome')::date,false);
  if rev<>(x.connect_sale->>'revision')::integer+1 then raise exception 'legacy portal sale receipt mismatch';end if;
  raise exception 'rollback sample only' using errcode='Z0001';
 exception when sqlstate 'Z0001' then null;end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a001-0000000000cb"}',false);
do $$declare lead uuid;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 if exists(select 1 from public.portal_inquiries where id=lead)
  or exists(select 1 from public.portal_inquiry_notes where inquiry_id=lead)
 then raise exception 'foreign legacy portal saw staff data';end if;
end $$;
reset role;reset session authorization;
do $$declare lead uuid;rep uuid:='00000000-0000-4000-c002-000000000002'; mgr uuid:='00000000-0000-4000-c002-000000000001';begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 if (select count(*) from public.inquiry_notes where inquiry_id=lead and author_staff_member_id=rep)<>1
  or (select count(*) from public.inquiry_events where inquiry_id=lead and actor_staff_member_id=rep and kind='note_added')<>1
  or (select count(*) from public.inquiry_events where inquiry_id=lead and actor_staff_member_id=rep and kind='status_changed')<>1
  or (select count(*) from public.inquiry_events where inquiry_id=lead and actor_staff_member_id=mgr and kind='status_changed')<>1
  or (select count(*) from public.connect_followups where inquiry_id=lead and staff_actor_id=rep)<>2
  or (select count(*) from public.connect_sales where inquiry_id=lead and staff_actor_id=rep)<>1
  or (select count(*) from public.connect_sales where inquiry_id=lead and staff_actor_id=mgr)<>1
 then raise exception 'canonical staff audit trail wrong';end if;
 if exists(select 1 from public.notification_jobs where inquiry_id=lead)
  or exists(select 1 from public.portal_users where auth_user_id in(select auth_user_id from connect_baseline_private.staff_members))
 then raise exception 'staff operations generated alerts or broad grants';end if;
 if has_function_privilege('anon','public.connect_product_staff_detail(uuid,uuid)','execute')
   or has_function_privilege('service_role','public.connect_product_staff_add_note(uuid,uuid,integer,uuid,text)','execute')
   or has_table_privilege('authenticated','connect_baseline_private.staff_members','SELECT')
   or exists(select 1 from unnest(array['inquiries','inquiry_notes','inquiry_events','connect_followups','connect_sales']) tbl
       where has_table_privilege('authenticated','public.'||tbl,'INSERT') or has_table_privilege('authenticated','public.'||tbl,'UPDATE'))
 then raise exception 'staff operation privilege leaked';end if;
end $$;
select 'Compass Connect staff detail / canonical note, follow-up and sale rehearsal passed' as result;
