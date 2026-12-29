-- Fixture only: additive staff actor identity on the CANONICAL lead histories.
-- No portal_users rows, portal grants, notification jobs, contact mutations, or sends.
-- Production promotion requires a separate migration review against the current live schema.
do $$
declare spec record; old_check text;
begin
  for spec in select * from (values
    ('inquiry_notes','inquiry_notes_author_kind_check','author_kind'),
    ('inquiry_events','inquiry_events_actor_kind_check','actor_kind')
  ) as t(tbl,con,col) loop
    select pg_get_expr(conbin,conrelid) into old_check from pg_constraint
      where conrelid=to_regclass('public.'||spec.tbl) and conname=spec.con and contype='c';
    if old_check is null then raise exception 'rehearsal expected actor constraint is absent: %',spec.con;end if;
    -- Preserve every currently valid original actor value verbatim.
    execute format('alter table public.%I drop constraint %I',spec.tbl,spec.con);
    execute format('alter table public.%I add constraint %I check ((%s) or %I = ''staff'')',spec.tbl,spec.con,old_check,spec.col);
  end loop;
end $$;
alter table public.inquiry_notes
 add column author_staff_member_id uuid,
 add column staff_request_id uuid,
 add column staff_assignment_revision integer,
 add foreign key(author_staff_member_id,client_id) references connect_baseline_private.staff_members(id,client_id),
 add constraint rehearsal_note_staff_shape check(
  (author_kind='staff' and author_staff_member_id is not null and staff_request_id is not null and staff_assignment_revision>=0
   and staff_assignment_revision is not null and author_team_member_id is null and author_portal_user_id is null)
  or (author_kind<>'staff' and author_staff_member_id is null and staff_request_id is null and staff_assignment_revision is null));
create unique index rehearsal_note_request on public.inquiry_notes(inquiry_id,staff_request_id) where staff_request_id is not null;
alter table public.inquiry_events
 add column actor_staff_member_id uuid,
 add column staff_assignment_revision integer,
 add foreign key(actor_staff_member_id,client_id) references connect_baseline_private.staff_members(id,client_id),
 add constraint rehearsal_event_staff_shape check(
  (actor_kind='staff' and actor_staff_member_id is not null and staff_assignment_revision>=0 and staff_assignment_revision is not null
   and actor_team_member_id is null and actor_portal_user_id is null and kind in ('note_added','status_changed'))
  or (actor_kind<>'staff' and actor_staff_member_id is null and staff_assignment_revision is null));
alter table public.connect_followups
 add column staff_actor_id uuid,
 add column staff_request_id uuid,
 add column staff_assignment_revision integer,
 add column staff_payload_sha256 text,
 add foreign key(staff_actor_id,client_id) references connect_baseline_private.staff_members(id,client_id),
 add constraint rehearsal_followup_staff_shape check(
  (staff_actor_id is not null and actor_id is null and staff_request_id is not null
   and staff_assignment_revision is not null and staff_assignment_revision>=0
   and staff_payload_sha256 is not null and staff_payload_sha256 ~ '^[a-f0-9]{64}$')
  or (staff_actor_id is null and staff_request_id is null and staff_assignment_revision is null and staff_payload_sha256 is null));
create unique index rehearsal_followup_request on public.connect_followups(inquiry_id,staff_request_id) where staff_request_id is not null;
alter table public.connect_sales
 add column staff_actor_id uuid,
 add column staff_request_id uuid,
 add column staff_assignment_revision integer,
 add column staff_payload_sha256 text,
 add foreign key(staff_actor_id,client_id) references connect_baseline_private.staff_members(id,client_id),
 add constraint rehearsal_sale_staff_shape check(
  (staff_actor_id is not null and actor_id is null and staff_request_id is not null
   and staff_assignment_revision is not null and staff_assignment_revision>=0
   and staff_payload_sha256 is not null and staff_payload_sha256 ~ '^[a-f0-9]{64}$')
  or (staff_actor_id is null and staff_request_id is null and staff_assignment_revision is null and staff_payload_sha256 is null));
create unique index rehearsal_sale_request on public.connect_sales(inquiry_id,staff_request_id) where staff_request_id is not null;

-- Read-time scope helper. The authorized reason for access is an active, exact
-- account staff membership and the latest assignment to that rep; owners and
-- managers may review the entire account. No generic legacy portal fallback.
create function connect_baseline_private.staff_scope(p_client uuid,p_inquiry uuid)
returns table(member_id uuid,member_name text,member_role text,assignment_revision integer)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select m.id,m.display_name,m.role,coalesce(a.revision,0)
  from connect_baseline_private.staff_members m
  join connect_baseline_private.baseline_settings b on b.client_id=m.client_id
  join public.crm_lite_settings s on s.client_id=m.client_id
  join public.inquiries i on i.client_id=m.client_id and i.id=p_inquiry
  left join lateral (
    select l.revision,l.assigned_member_id from connect_baseline_private.lead_assignments l
      where l.inquiry_id=i.id and l.client_id=i.client_id order by l.revision desc limit 1
  ) a on true
  where m.client_id=p_client and m.auth_user_id=auth.uid() and m.active and s.enabled and s.workspace_enabled
    and (m.role in('owner','manager') or (m.role='rep' and a.assigned_member_id=m.id))
$$;
revoke all on function connect_baseline_private.staff_scope(uuid,uuid) from public,anon,authenticated,service_role;

-- Take the same inquiry-row lock as assignment edits before recomputing scope.
-- Membership/settings locks prevent revocation and closing the workspace mid-write.
-- For a sale serialize account-wide as the existing repeat-contact safeguard does.
create function connect_baseline_private.lock_staff_scope(p_client uuid,p_inquiry uuid,p_expected integer,p_sale boolean default false)
returns table(member_id uuid,member_name text,member_role text,assignment_revision integer)
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare m_id uuid; scoped record;
begin
 select m.id into m_id from connect_baseline_private.staff_members m
  where m.client_id=p_client and m.auth_user_id=auth.uid() and m.active and m.role in('owner','manager','rep') for share;
 if m_id is null then raise exception 'staff_unavailable' using errcode='42501';end if;
 perform 1 from connect_baseline_private.baseline_settings b where b.client_id=p_client for share;
 if not found then raise exception 'staff_unavailable' using errcode='42501';end if;
 if p_sale then
   perform 1 from public.crm_lite_settings s where s.client_id=p_client and s.enabled and s.workspace_enabled for update;
 else
   perform 1 from public.crm_lite_settings s where s.client_id=p_client and s.enabled and s.workspace_enabled for share;
 end if;
 if not found then raise exception 'staff_unavailable' using errcode='42501';end if;
 perform 1 from public.inquiries i where i.id=p_inquiry and i.client_id=p_client for update;
 if not found then raise exception 'staff_unavailable' using errcode='42501';end if;
 select * into scoped from connect_baseline_private.staff_scope(p_client,p_inquiry);
 if scoped.member_id is null or scoped.member_id<>m_id then raise exception 'staff_unavailable' using errcode='42501';end if;
 if p_expected is distinct from scoped.assignment_revision then raise exception 'staff_assignment_changed' using errcode='40001';end if;
 return query select scoped.member_id,scoped.member_name,scoped.member_role,scoped.assignment_revision;
end $$;
revoke all on function connect_baseline_private.lock_staff_scope(uuid,uuid,integer,boolean) from public,anon,authenticated,service_role;

-- Preserve the ordinary CRM guard exactly. A narrow new trigger branch covers
-- INSERTs of correctly attributed staff note/status history and a status-only
-- UPDATE during the scoped sales RPC. It does not extend crm_caller(), generic
-- CRM write functions, RLS, portal membership, or unrestricted table access.
-- GUC is a function-context marker, not authorization; the trigger re-checks
-- actual tenant membership and assignment on every new staff history row.
do $$
declare source text; candidate text; anchor text:='  if crm_in_write() or crm_caller() = ''superuser'' then';
begin
 select pg_get_functiondef('public.crm_guard_function_only()'::regprocedure) into source;
 candidate:=replace(source,anchor,$patch$
  if tg_op='INSERT' and current_setting('compass.staff_note_or_sale_write',true)='on' then
    if tg_table_name='inquiry_notes' then
      if new.author_kind='staff' and exists(
        select 1 from connect_baseline_private.staff_scope(new.client_id,new.inquiry_id) m
        where m.member_id=new.author_staff_member_id and m.member_name=new.author_name
          and m.assignment_revision=new.staff_assignment_revision
      ) then return new;end if;
    elsif tg_table_name='inquiry_events' then
      if new.actor_kind='staff' and exists(
        select 1 from connect_baseline_private.staff_scope(new.client_id,new.inquiry_id) m
        where m.member_id=new.actor_staff_member_id and m.member_name=new.actor_name
          and m.assignment_revision=new.staff_assignment_revision
      ) and (
        (new.kind='note_added' and exists(select 1 from public.inquiry_notes n
          where n.id::text=new.detail->>'note_id' and n.inquiry_id=new.inquiry_id and n.client_id=new.client_id
            and n.author_staff_member_id=new.actor_staff_member_id and n.staff_assignment_revision=new.staff_assignment_revision))
        or (new.kind='status_changed' and new.from_status<>new.to_status and exists(select 1 from public.inquiries i
          where i.id=new.inquiry_id and i.client_id=new.client_id and i.status=new.to_status))
      ) then return new;end if;
    end if;
  elsif tg_op='UPDATE' and tg_table_name='inquiries' and current_setting('compass.staff_note_or_sale_write',true)='on' then
    if (to_jsonb(new)-array['status','status_changed_at','updated_at'])=(to_jsonb(old)-array['status','status_changed_at','updated_at'])
      and new.status<>old.status and new.status in ('new','contacted','closed')
      and new.status_changed_at=now()
      and exists(select 1 from connect_baseline_private.staff_scope(old.client_id,old.id))
    then return new;end if;
  end if;
$patch$||anchor);
 if source=candidate then raise exception 'staff operation rehearsal: canonical CRM guard changed';end if;
 execute candidate;
end $$;

create function connect_baseline_private.staff_detail(p_client uuid,p_inquiry uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare scoped record; result jsonb;
begin
 select * into scoped from connect_baseline_private.staff_scope(p_client,p_inquiry);
 if scoped.member_id is null then raise exception 'staff_unavailable' using errcode='42501';end if;
 select jsonb_build_object('client_id',i.client_id,'id',i.id,'name',i.name,'email',i.email,'phone',i.phone,
    'service_type',i.service_type,'message',i.message,'received_at',i.received_at,'status',i.status,'status_changed_at',i.status_changed_at,
    'time_zone',b.time_zone,'business_today',(now() at time zone b.time_zone)::date,'role',scoped.member_role,'assignment_revision',scoped.assignment_revision,
    'notes',coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc,n.id)
      from (select n.id,n.body,n.author_name,n.author_kind,n.created_at from public.inquiry_notes n
       where n.client_id=i.client_id and n.inquiry_id=i.id order by n.created_at desc,n.id limit 100) n),'[]'::jsonb),
    'followup',(select jsonb_build_object('revision',f.revision,'action',f.action,'due',f.due_on,'task',f.task)
      from public.connect_followups f where f.client_id=i.client_id and f.inquiry_id=i.id order by f.revision desc limit 1),
    'sale',(select jsonb_build_object('revision',x.revision,'requires_manager_correction',x.stage in ('won','lost'))||
      case when x.status_at is not distinct from i.status_changed_at and i.status=case when x.stage in ('won','lost') then 'closed'
       when x.stage='estimate' then 'contacted' else x.stage end
      then jsonb_build_object('stage',x.stage,'estimate',x.estimate_cents,'agreed',x.agreed_cents,'reason',x.loss_reason,'outcome',x.outcome_on)
      else '{}'::jsonb end
      from public.connect_sales x where x.client_id=i.client_id and x.inquiry_id=i.id order by x.revision desc limit 1))
 into result from public.inquiries i join connect_baseline_private.baseline_settings b on b.client_id=i.client_id
 where i.id=p_inquiry and i.client_id=p_client;
 return result;
end $$;
revoke all on function connect_baseline_private.staff_detail(uuid,uuid) from public,anon,authenticated,service_role;

create function connect_baseline_private.staff_add_note(p_client uuid,p_inquiry uuid,p_assignment integer,p_request uuid,p_body text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare scoped record; existing record; note_id uuid; body text:=btrim(coalesce(p_body,''));
begin
 select * into scoped from connect_baseline_private.lock_staff_scope(p_client,p_inquiry,p_assignment,false);
 if p_request is null or length(body) not between 1 and 5000 then raise exception 'invalid_note' using errcode='22023';end if;
 select n.id,n.body,n.author_staff_member_id,n.staff_assignment_revision into existing from public.inquiry_notes n
  where n.client_id=p_client and n.inquiry_id=p_inquiry and n.staff_request_id=p_request;
 if found then
   if (existing.body,existing.author_staff_member_id,existing.staff_assignment_revision) is distinct from (body,scoped.member_id,p_assignment)
      then raise exception 'staff_note_request_conflict' using errcode='40001';end if;
   return jsonb_build_object('note_id',existing.id,'duplicate',true);
 end if;
 perform set_config('compass.staff_note_or_sale_write','on',true);
 insert into public.inquiry_notes(client_id,inquiry_id,body,author_kind,author_name,author_staff_member_id,staff_request_id,staff_assignment_revision)
 values(p_client,p_inquiry,body,'staff',scoped.member_name,scoped.member_id,p_request,p_assignment) returning id into note_id;
 insert into public.inquiry_events(client_id,inquiry_id,kind,detail,actor_kind,actor_name,actor_staff_member_id,staff_assignment_revision)
 values(p_client,p_inquiry,'note_added',jsonb_build_object('note_id',note_id),'staff',scoped.member_name,scoped.member_id,p_assignment);
 perform set_config('compass.staff_note_or_sale_write','',true);
 return jsonb_build_object('note_id',note_id,'duplicate',false);
end $$;
revoke all on function connect_baseline_private.staff_add_note(uuid,uuid,integer,uuid,text) from public,anon,authenticated,service_role;

-- Same latest revision and transition rules as the existing portal follow-up.
-- The staff actor has its own immutable FK; owner/manager/rep share canonical history.
create function connect_baseline_private.staff_followup(
 p_client uuid,p_inquiry uuid,p_assignment integer,p_request uuid,p_revision integer,p_action text,p_due date,p_task text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare scoped record; prior public.connect_followups%rowtype; previous public.connect_followups%rowtype; current_status text; active boolean; payload text;
begin
 select * into scoped from connect_baseline_private.lock_staff_scope(p_client,p_inquiry,p_assignment,false);
 if p_request is null or p_revision is null or p_revision<0 then raise exception 'invalid_followup' using errcode='22023';end if;
 payload:=encode(sha256(convert_to(jsonb_build_array(p_assignment,p_revision,p_action,p_due,p_task)::text,'UTF8')),'hex');
 select * into prior from public.connect_followups f where f.client_id=p_client and f.inquiry_id=p_inquiry and f.staff_request_id=p_request;
 if found then
   if (prior.staff_actor_id,prior.staff_payload_sha256) is distinct from (scoped.member_id,payload)
      then raise exception 'staff_followup_request_conflict' using errcode='40001';end if;
   return jsonb_build_object('revision',prior.revision,'duplicate',true);
 end if;
 select i.status into current_status from public.inquiries i where i.id=p_inquiry and i.client_id=p_client;
 select * into previous from public.connect_followups f where f.client_id=p_client and f.inquiry_id=p_inquiry order by f.revision desc limit 1;
 if p_revision is distinct from coalesce(previous.revision,0) then raise exception 'followup_changed' using errcode='40001';end if;
 active:=coalesce(previous.action<>'completed',false);
 if p_action='completed' and active then p_due:=previous.due_on;p_task:=previous.task;
 elsif p_action is distinct from (case when active then 'rescheduled' else 'scheduled' end)
    or current_status='closed' or p_due is null or not isfinite(p_due) or p_due not between date '2000-01-01' and date '2100-12-31'
    or p_task is null or length(btrim(p_task)) not between 1 and 160
 then raise exception 'invalid_followup' using errcode='22023';end if;
 insert into public.connect_followups(inquiry_id,client_id,revision,action,due_on,task,staff_actor_id,staff_request_id,staff_assignment_revision,staff_payload_sha256)
 values(p_inquiry,p_client,p_revision+1,p_action,p_due,btrim(p_task),scoped.member_id,p_request,p_assignment,payload);
 return jsonb_build_object('revision',p_revision+1,'duplicate',false);
end $$;
revoke all on function connect_baseline_private.staff_followup(uuid,uuid,integer,uuid,integer,text,date,text) from public,anon,authenticated,service_role;

-- Same sales revision/status concurrency, date bounds, repeat-contact guard,
-- and status transition as legacy Connect. No automatic classification,
-- notifications, payment, or charge. Staff do not inherit legacy portal RPCs.
create function connect_baseline_private.staff_sale(
 p_client uuid,p_inquiry uuid,p_assignment integer,p_request uuid,p_revision integer,p_status text,p_changed timestamptz,
 p_stage text,p_estimate bigint,p_agreed bigint,p_reason text,p_outcome date,p_distinct boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare scoped record; lead public.inquiries%rowtype; prior public.connect_sales%rowtype; previous public.connect_sales%rowtype;
 target text; changed timestamptz; tz text; payload text;
begin
 select * into scoped from connect_baseline_private.lock_staff_scope(p_client,p_inquiry,p_assignment,true);
 if p_request is null or p_revision is null or p_revision<0 then raise exception 'invalid_sale' using errcode='22023';end if;
 payload:=encode(sha256(convert_to(jsonb_build_array(p_assignment,p_revision,p_status,extract(epoch from p_changed),p_stage,p_estimate,p_agreed,p_reason,p_outcome,p_distinct)::text,'UTF8')),'hex');
 select * into prior from public.connect_sales x where x.client_id=p_client and x.inquiry_id=p_inquiry and x.staff_request_id=p_request;
 if found then
  if (prior.staff_actor_id,prior.staff_payload_sha256) is distinct from (scoped.member_id,payload)
   then raise exception 'staff_sale_request_conflict' using errcode='40001';end if;
  return jsonb_build_object('revision',prior.revision,'duplicate',true);
 end if;
 select * into lead from public.inquiries i where i.id=p_inquiry and i.client_id=p_client;
 select b.time_zone into tz from connect_baseline_private.baseline_settings b where b.client_id=p_client;
 select * into previous from public.connect_sales x where x.client_id=p_client and x.inquiry_id=p_inquiry order by x.revision desc limit 1;
 if p_revision is distinct from coalesce(previous.revision,0) or p_status is distinct from lead.status
   or p_changed is distinct from lead.status_changed_at then raise exception 'sale_changed' using errcode='40001';end if;
 -- A rep may close an assigned open opportunity once, and exact saved retries
 -- return the original receipt above. Any prior or current closed outcome is a
 -- manager correction, even when the rep entered it; preserve all revisions.
 if scoped.member_role='rep' and (lead.status='closed' or coalesce(previous.stage in ('won','lost'),false))
 then raise exception 'staff_closed_sale_requires_manager' using errcode='42501';end if;
 p_reason:=nullif(btrim(p_reason),'');
 if p_stage is null or p_stage not in ('new','contacted','estimate','won','lost')
   or (p_stage='estimate' and p_estimate is null)
   or (p_stage='won')<>(p_agreed is not null) or (p_stage='lost')<>(p_reason is not null)
   or (p_stage in ('won','lost'))<>(p_outcome is not null)
   or p_outcome<(lead.received_at at time zone tz)::date or p_outcome>(now() at time zone tz)::date
   or p_estimate not between 1 and 99999999999 or p_agreed not between 1 and 99999999999 or length(p_reason)>200
 then raise exception 'invalid_sale' using errcode='22023';end if;
 if p_distinct is true and scoped.member_role='rep' then raise exception 'distinct_sale_requires_manager' using errcode='42501';end if;
 if p_stage='won' and p_distinct is not true and exists(
   select 1 from public.inquiries i
   join lateral (select * from public.connect_sales x where x.inquiry_id=i.id and x.client_id=i.client_id order by revision desc limit 1) last_sale on true
   where i.client_id=p_client and i.id<>p_inquiry and i.status='closed'
     and last_sale.stage='won' and last_sale.status_at is not distinct from i.status_changed_at
     and ((nullif(i.phone_e164,'')=lead.phone_e164) or lower(nullif(btrim(i.email),''))=lower(btrim(lead.email)))
 ) then raise exception 'possible_duplicate' using errcode='22023';end if;
 target:=case when p_stage in ('won','lost') then 'closed' when p_stage='estimate' then 'contacted' else p_stage end;
 changed:=lead.status_changed_at;
 if target<>lead.status then
   perform set_config('compass.staff_note_or_sale_write','on',true);
   update public.inquiries set status=target,status_changed_at=now() where id=p_inquiry and client_id=p_client returning status_changed_at into changed;
   insert into public.inquiry_events(client_id,inquiry_id,kind,from_status,to_status,actor_kind,actor_name,actor_staff_member_id,staff_assignment_revision)
   values(p_client,p_inquiry,'status_changed',lead.status,target,'staff',scoped.member_name,scoped.member_id,p_assignment);
   perform set_config('compass.staff_note_or_sale_write','',true);
 end if;
 insert into public.connect_sales(inquiry_id,client_id,revision,stage,estimate_cents,agreed_cents,loss_reason,outcome_on,status_at,
   staff_actor_id,staff_request_id,staff_assignment_revision,staff_payload_sha256)
 values(p_inquiry,p_client,p_revision+1,p_stage,p_estimate,p_agreed,p_reason,p_outcome,changed,
   scoped.member_id,p_request,p_assignment,payload);
 return jsonb_build_object('revision',p_revision+1,'duplicate',false);
end $$;
revoke all on function connect_baseline_private.staff_sale(uuid,uuid,integer,uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) from public,anon,authenticated,service_role;

-- Exact invoker wrappers; authenticated only. Private implementation repeats
-- role/assignment checks, so even directly naming a private RPC cannot broaden scope.
grant execute on function connect_baseline_private.staff_detail(uuid,uuid) to authenticated;
grant execute on function connect_baseline_private.staff_add_note(uuid,uuid,integer,uuid,text) to authenticated;
grant execute on function connect_baseline_private.staff_followup(uuid,uuid,integer,uuid,integer,text,date,text) to authenticated;
grant execute on function connect_baseline_private.staff_sale(uuid,uuid,integer,uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) to authenticated;
create function public.connect_product_staff_detail(p_client uuid,p_inquiry uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.staff_detail(p_client,p_inquiry)$$;
create function public.connect_product_staff_add_note(p_client uuid,p_inquiry uuid,p_assignment integer,p_request uuid,p_body text)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.staff_add_note(p_client,p_inquiry,p_assignment,p_request,p_body)$$;
create function public.connect_product_staff_followup(p_client uuid,p_inquiry uuid,p_assignment integer,p_request uuid,p_revision integer,p_action text,p_due date,p_task text)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.staff_followup(p_client,p_inquiry,p_assignment,p_request,p_revision,p_action,p_due,p_task)$$;
create function public.connect_product_staff_sale(p_client uuid,p_inquiry uuid,p_assignment integer,p_request uuid,p_revision integer,p_status text,p_changed timestamptz,p_stage text,p_estimate bigint,p_agreed bigint,p_reason text,p_outcome date,p_distinct boolean)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.staff_sale(p_client,p_inquiry,p_assignment,p_request,p_revision,p_status,p_changed,p_stage,p_estimate,p_agreed,p_reason,p_outcome,p_distinct)$$;
revoke all on function public.connect_product_staff_detail(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.connect_product_staff_add_note(uuid,uuid,integer,uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.connect_product_staff_followup(uuid,uuid,integer,uuid,integer,text,date,text) from public,anon,authenticated,service_role;
revoke all on function public.connect_product_staff_sale(uuid,uuid,integer,uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) from public,anon,authenticated,service_role;
grant execute on function public.connect_product_staff_detail(uuid,uuid) to authenticated;
grant execute on function public.connect_product_staff_add_note(uuid,uuid,integer,uuid,text) to authenticated;
grant execute on function public.connect_product_staff_followup(uuid,uuid,integer,uuid,integer,text,date,text) to authenticated;
grant execute on function public.connect_product_staff_sale(uuid,uuid,integer,uuid,integer,text,timestamptz,text,bigint,bigint,text,date,boolean) to authenticated;
