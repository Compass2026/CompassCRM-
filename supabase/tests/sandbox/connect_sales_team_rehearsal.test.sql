-- Actual authenticator session replay with account A/B and no new pilot grants.
\set ON_ERROR_STOP on
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-a002-000000000001','fictional-manager-a@example.test',now()),
 ('00000000-0000-4000-a002-000000000002','fictional-rep-one@example.test',now()),
 ('00000000-0000-4000-a002-000000000003','fictional-rep-two@example.test',now()),
 ('00000000-0000-4000-a002-000000000004','fictional-manager-b@example.test',now()),
 ('00000000-0000-4000-a002-000000000005','fictional-viewer-a@example.test',now());
insert into connect_baseline_private.staff_members(id,client_id,auth_user_id,display_name,role,active) values
 ('00000000-0000-4000-c002-000000000001','00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-a002-000000000001','Fictional Manager A','manager',true),
 ('00000000-0000-4000-c002-000000000002','00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-a002-000000000002','Fictional Rep One','rep',true),
 ('00000000-0000-4000-c002-000000000003','00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-a002-000000000003','Fictional Rep Two','rep',true),
 ('00000000-0000-4000-c002-000000000004','00000000-0000-4000-b001-0000000000cb','00000000-0000-4000-a002-000000000004','Fictional Manager B','manager',true),
 ('00000000-0000-4000-c002-000000000005','00000000-0000-4000-b001-0000000000ca','00000000-0000-4000-a002-000000000005','Fictional Viewer A','viewer',true);

-- Authenticator manager assigns the canonical A inquiry and replays the exact request.
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000001"}',false);
do $$
declare c uuid:='00000000-0000-4000-b001-0000000000ca'; lead uuid; r jsonb; req uuid:='00000000-0000-4000-d002-000000000001';
begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 r:=public.connect_product_staff_leads(c);
 if r->>'role'<>'manager' or jsonb_array_length(r->'rows')<>1 or (r->'rows'->0->>'assigned_member_id') is not null then raise exception 'manager queue wrong'; end if;
 r:=public.connect_product_assign_lead(c,lead,'00000000-0000-4000-c002-000000000002',0,req);
 if r->>'revision'<>'1' or r->>'duplicate'<>'false' then raise exception 'assignment receipt wrong'; end if;
 r:=public.connect_product_assign_lead(c,lead,'00000000-0000-4000-c002-000000000002',0,req);
 if r->>'duplicate'<>'true' then raise exception 'assignment retry duplicated'; end if;
 begin perform public.connect_product_assign_lead(c,lead,null,0,gen_random_uuid());raise exception 'stale assignment accepted';
 exception when serialization_failure then null; end;
 begin perform public.connect_product_assign_lead(c,lead,'00000000-0000-4000-c002-000000000004',1,gen_random_uuid());raise exception 'cross-tenant assignment accepted';
 exception when insufficient_privilege then null; end;
 begin perform public.connect_product_assign_lead(c,lead,'00000000-0000-4000-c002-000000000005',1,gen_random_uuid());raise exception 'viewer assignment accepted';
 exception when insufficient_privilege then null; end;
 begin perform public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000cb');raise exception 'other team read accepted';
 exception when insufficient_privilege then null; end;
end $$;

-- Rep cannot claim, reassign, or browse generic portal records. Only assigned A.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000002"}',false);
do $$
declare c uuid:='00000000-0000-4000-b001-0000000000ca'; lead uuid; r jsonb;
begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 r:=public.connect_product_staff_leads(c);
 if r->>'role'<>'rep' or jsonb_array_length(r->'rows')<>1 or r->'rows'->0->>'id'<>lead::text then raise exception 'assigned rep scope wrong'; end if;
 if (r->'rows'->0 ? 'email') or (r->'rows'->0 ? 'phone') or (r->'rows'->0 ? 'message') then raise exception 'summary contains private contact details'; end if;
 if exists(select 1 from public.portal_inquiries) then raise exception 'new staff got broad pilot reads'; end if;
 begin perform public.connect_product_assign_lead(c,lead,null,1,gen_random_uuid());raise exception 'rep reassigned lead';
 exception when insufficient_privilege then null; end;
 begin perform public.crm_connect_followup(lead,0,'scheduled',current_date+1,'Unapproved rep action');raise exception 'rep obtained old pilot followup write';
 exception when insufficient_privilege then null; end;
 begin perform 1 from connect_baseline_private.lead_assignments;raise exception 'direct private ledger read';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000003"}',false);
do $$ begin
 if jsonb_array_length(public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000ca')->'rows')<>0 then raise exception 'unassigned rep saw lead'; end if;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000004"}',false);
do $$ begin
 if jsonb_array_length(public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000cb')->'rows')<>1 then raise exception 'manager B queue wrong'; end if;
 begin perform public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000ca');raise exception 'manager B saw A';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000005"}',false);
do $$ begin
 begin perform public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000ca');raise exception 'viewer enabled before explicit read policy';
 exception when insufficient_privilege then null; end;
end $$;
-- Manager reassigns; former assignee immediately loses access.
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000001"}',false);
do $$declare lead uuid;r jsonb;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 r:=public.connect_product_assign_lead('00000000-0000-4000-b001-0000000000ca',lead,'00000000-0000-4000-c002-000000000003',1,gen_random_uuid());
 if r->>'revision'<>'2' then raise exception 'reassign revision wrong'; end if;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000002"}',false);
do $$ begin
 if jsonb_array_length(public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000ca')->'rows')<>0 then raise exception 'old rep still sees reassigned lead'; end if;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000003"}',false);
do $$ begin
 if jsonb_array_length(public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000ca')->'rows')<>1 then raise exception 'new rep cannot see assigned lead'; end if;
end $$;
reset role; reset session authorization;
update connect_baseline_private.staff_members set active=false where id='00000000-0000-4000-c002-000000000003';
set session authorization authenticator;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000003"}',false);
do $$ begin
 begin perform public.connect_product_staff_leads('00000000-0000-4000-b001-0000000000ca');raise exception 'revoked representative retained access';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a002-000000000001"}',false);
do $$declare c uuid:='00000000-0000-4000-b001-0000000000ca'; lead uuid;r jsonb;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 r:=public.connect_product_staff_leads(c);
 if r->'rows'->0->>'assignee_active'<>'false' then raise exception 'inactive assignee not surfaced'; end if;
 begin perform public.connect_product_assign_lead(c,lead,'00000000-0000-4000-c002-000000000003',2,gen_random_uuid());raise exception 'inactive rep assigned';
 exception when insufficient_privilege then null; end;
 r:=public.connect_product_assign_lead(c,lead,null,2,gen_random_uuid());
 if r->>'revision'<>'3' then raise exception 'unassign revision wrong'; end if;
end $$;
reset role;reset session authorization;
do $$declare lead uuid;begin
 select (v->>'inquiry_id')::uuid into lead from baseline_replay.saved where k='a';
 if (select count(*) from connect_baseline_private.lead_assignments where inquiry_id=lead)<>3 then raise exception 'assignment audit history wrong'; end if;
 if exists(select 1 from public.portal_users where auth_user_id in(select auth_user_id from connect_baseline_private.staff_members))
 then raise exception 'new staff received broad portal memberships'; end if;
 if exists(select 1 from public.notification_jobs where inquiry_id=lead) then raise exception 'assignment generated a notification'; end if;
 if has_function_privilege('anon','public.connect_product_staff_leads(uuid)','execute') or
 has_function_privilege('service_role','public.connect_product_assign_lead(uuid,uuid,uuid,integer,uuid)','execute')
 then raise exception 'staff role RPC privilege leaked'; end if;
end $$;
select 'Compass Connect assigned-only sales team and manager ownership rehearsal passed' as result;
