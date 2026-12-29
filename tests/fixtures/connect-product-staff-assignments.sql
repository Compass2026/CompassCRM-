-- Sales team role/ownership candidate for the disposable Connect rehearsal.
-- Do NOT grant account-wide portal access to these memberships. No invitation
-- or real auth.user creation, and no change to the existing BHG pilot grants.
create table connect_baseline_private.staff_members(
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  auth_user_id uuid references auth.users(id) on delete set null,
  display_name text not null check(length(btrim(display_name)) between 1 and 120),
  role text not null check(role in('owner','manager','rep','viewer')),
  active boolean not null default false,
  created_at timestamptz not null default now(),
  unique(client_id,auth_user_id),unique(id,client_id)
);
alter table connect_baseline_private.staff_members enable row level security;
revoke all on connect_baseline_private.staff_members from public,anon,authenticated,service_role;

create table connect_baseline_private.lead_assignments(
  inquiry_id uuid not null,client_id uuid not null,
  revision integer not null check(revision>0),
  request_id uuid not null,
  expected_revision integer not null check(expected_revision>=0 and revision=expected_revision+1),
  assigned_member_id uuid,
  actor_member_id uuid not null,
  assigned_at timestamptz not null default now(),
  primary key(inquiry_id,revision),
  unique(inquiry_id,request_id),
  foreign key(inquiry_id,client_id) references public.inquiries(id,client_id) on delete cascade,
  foreign key(assigned_member_id,client_id) references connect_baseline_private.staff_members(id,client_id),
  foreign key(actor_member_id,client_id) references connect_baseline_private.staff_members(id,client_id)
);
alter table connect_baseline_private.lead_assignments enable row level security;
revoke all on connect_baseline_private.lead_assignments from public,anon,authenticated,service_role;

-- Staff use distinct auth identities with explicitly approved membership;
-- this check never falls back to generic portal or agency team permissions.
create function connect_baseline_private.staff_leads(p_client uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare member_id uuid; member_role text; result jsonb; business_name text;
begin
  select m.id,m.role into member_id,member_role
  from connect_baseline_private.staff_members m
  join connect_baseline_private.baseline_settings b on b.client_id=m.client_id
  join public.crm_lite_settings s on s.client_id=m.client_id
  where m.client_id=p_client and m.auth_user_id=auth.uid() and m.active and s.enabled and s.workspace_enabled;
  if member_id is null or member_role not in('owner','manager','rep')
    then raise exception 'staff_unavailable' using errcode='42501'; end if;
  select c.name into business_name from public.clients c where c.id=p_client;
  -- Only assigned records for reps. An owner or manager can see unassigned
  -- queue and assignments to active or inactive colleagues. No contact
  -- details, notes, message body, exports, provider access or sends here.
  select coalesce(jsonb_agg(to_jsonb(r) order by r.received_at desc,r.id),'[]'::jsonb) into result from (
    select i.id,i.name,i.service_type,i.status,i.received_at,
      a.assigned_member_id, coalesce(a.revision,0) as assignment_revision,
      m.display_name as assigned_name,coalesce(m.active and m.auth_user_id is not null,false) as assignee_active
    from public.inquiries i
    left join lateral (
      select l.revision,l.assigned_member_id from connect_baseline_private.lead_assignments l
       where l.inquiry_id=i.id and l.client_id=i.client_id order by l.revision desc limit 1
    ) a on true
    left join connect_baseline_private.staff_members m on m.id=a.assigned_member_id and m.client_id=i.client_id
    where i.client_id=p_client and (member_role in('owner','manager') or a.assigned_member_id=member_id)
    order by i.received_at desc,i.id limit 100
  ) r;
  return jsonb_build_object('client_id',p_client,'business_name',business_name,'role',member_role,'rows',result,'limit',100);
end $$;

create function connect_baseline_private.assign_lead(
 p_client uuid,p_inquiry uuid,p_assignee uuid,p_expected integer,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare actor_id uuid; actual_revision integer; prior record;
begin
  select m.id into actor_id
   from connect_baseline_private.staff_members m
   join connect_baseline_private.baseline_settings b on b.client_id=m.client_id
   join public.crm_lite_settings s on s.client_id=m.client_id
   where m.client_id=p_client and m.auth_user_id=auth.uid() and m.active
     and m.role in('owner','manager') and s.enabled and s.workspace_enabled
   for share of m,s;
  if actor_id is null or p_request is null or p_expected is null or p_expected<0
    then raise exception 'staff_assignment_unavailable' using errcode='42501'; end if;
  perform 1 from public.inquiries i where i.id=p_inquiry and i.client_id=p_client for update;
  if not found then raise exception 'staff_assignment_unavailable' using errcode='42501'; end if;
  select coalesce(max(l.revision),0) into actual_revision from connect_baseline_private.lead_assignments l
   where l.inquiry_id=p_inquiry and l.client_id=p_client;
  select l.revision,l.assigned_member_id,l.actor_member_id,l.expected_revision into prior
   from connect_baseline_private.lead_assignments l where l.inquiry_id=p_inquiry
     and l.client_id=p_client and l.request_id=p_request;
  if found then
    if (prior.assigned_member_id,prior.actor_member_id,prior.expected_revision)
      is distinct from (p_assignee,actor_id,p_expected) then
      raise exception 'staff_assignment_changed' using errcode='40001'; end if;
    return jsonb_build_object('revision',prior.revision,'current_revision',actual_revision,'duplicate',true);
  end if;
  if actual_revision<>p_expected then raise exception 'staff_assignment_changed' using errcode='40001'; end if;
  if p_assignee is not null then
    perform 1 from connect_baseline_private.staff_members m where m.id=p_assignee
      and m.client_id=p_client and m.active and m.auth_user_id is not null and m.role in('owner','manager','rep')
      for share;
    if not found then raise exception 'staff_assignment_unavailable' using errcode='42501'; end if;
  end if;
  insert into connect_baseline_private.lead_assignments(inquiry_id,client_id,revision,request_id,expected_revision,assigned_member_id,actor_member_id)
   values(p_inquiry,p_client,p_expected+1,p_request,p_expected,p_assignee,actor_id);
  return jsonb_build_object('revision',p_expected+1,'current_revision',p_expected+1,'duplicate',false);
end $$;

revoke all on function connect_baseline_private.staff_leads(uuid) from public,anon,authenticated,service_role;
revoke all on function connect_baseline_private.assign_lead(uuid,uuid,uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function connect_baseline_private.staff_leads(uuid) to authenticated;
grant execute on function connect_baseline_private.assign_lead(uuid,uuid,uuid,integer,uuid) to authenticated;
create function public.connect_product_staff_leads(p_client uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.staff_leads(p_client)$$;
create function public.connect_product_assign_lead(p_client uuid,p_inquiry uuid,p_assignee uuid,p_expected integer,p_request uuid)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.assign_lead(p_client,p_inquiry,p_assignee,p_expected,p_request)$$;
revoke all on function public.connect_product_staff_leads(uuid) from public,anon,authenticated,service_role;
revoke all on function public.connect_product_assign_lead(uuid,uuid,uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_product_staff_leads(uuid) to authenticated;
grant execute on function public.connect_product_assign_lead(uuid,uuid,uuid,integer,uuid) to authenticated;

create function connect_baseline_private.staff_roster(p_client uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(
  select 1 from connect_baseline_private.staff_members m
  join connect_baseline_private.baseline_settings b on b.client_id=m.client_id
  join public.crm_lite_settings s on s.client_id=m.client_id
  where m.client_id=p_client and m.auth_user_id=auth.uid() and m.active
   and m.role in ('owner','manager') and s.enabled and s.workspace_enabled
 ) then raise exception 'staff_unavailable' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.display_name,'role',m.role) order by m.display_name,m.id),'[]'::jsonb)
 into result from connect_baseline_private.staff_members m where m.client_id=p_client and m.active
 and m.auth_user_id is not null and m.role in('owner','manager','rep');
 return result;
end $$;
revoke all on function connect_baseline_private.staff_roster(uuid) from public,anon,authenticated,service_role;
grant execute on function connect_baseline_private.staff_roster(uuid) to authenticated;
create function public.connect_product_staff_roster(p_client uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog,pg_temp as
$$select connect_baseline_private.staff_roster(p_client)$$;
revoke all on function public.connect_product_staff_roster(uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_product_staff_roster(uuid) to authenticated;
