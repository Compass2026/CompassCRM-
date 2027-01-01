-- Exact production function definitions observed read-only 2027-01-01; no production data.
CREATE OR REPLACE FUNCTION connect_baseline_private.lock_bhg_staff_pilot(p_client uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
begin
 perform 1 from connect_baseline_private.bhg_staff_pilot p
 join public.portal_users u on u.id=p.manager_portal_user_id and u.client_id=p.client_id and u.is_active and u.access_scope='leads_only'
 join public.connect_pilot_access a on a.portal_user_id=u.id and a.client_id=p.client_id
 where p.client_id=p_client and p.enabled for share of p,u,a;
 if not found then raise exception 'staff_unavailable' using errcode='42501'; end if;
end $function$;

CREATE OR REPLACE FUNCTION connect_baseline_private.bhg_staff_member_valid(p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 select exists(select 1 from connect_baseline_private.staff_members m
   join connect_baseline_private.bhg_staff_pilot p on p.client_id=m.client_id and p.enabled
   join public.clients c on c.id=p.client_id and c.status='active' and c.service_scope='full'
   join public.crm_lite_settings s on s.client_id=p.client_id and s.enabled and s.portal_enabled and s.workspace_enabled
   join public.portal_users manager on manager.id=p.manager_portal_user_id and manager.client_id=p.client_id and manager.is_active and manager.access_scope='leads_only' and manager.auth_user_id is not null
   join public.connect_pilot_access a on a.portal_user_id=manager.id and a.client_id=p.client_id
   join connect_baseline_private.staff_identity_links l on l.staff_id=m.id and l.original_auth_user_id=m.auth_user_id
   join connect_baseline_private.auth_identity_space x on x.auth_user_id=m.auth_user_id
   where m.id=p_member and m.active and m.auth_user_id is not null and m.role in ('manager','rep') and
    ((m.legacy_manager_portal_id=manager.id and m.auth_user_id=manager.auth_user_id and m.role='manager' and x.identity_space='legacy')
    or (m.legacy_manager_portal_id is null and x.identity_space='staff'
      and not exists(select 1 from public.team_members t where t.auth_user_id=m.auth_user_id)
      and not exists(select 1 from public.portal_users u where u.auth_user_id=m.auth_user_id))))
$function$;

CREATE OR REPLACE FUNCTION connect_baseline_private.assign_lead(p_client uuid, p_inquiry uuid, p_assignee uuid, p_expected integer, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare actor_id uuid; actual_revision integer; prior record;
begin
  perform connect_baseline_private.lock_bhg_staff_pilot(p_client);
  select m.id into actor_id
   from connect_baseline_private.staff_members m
   join connect_baseline_private.bhg_staff_pilot b on b.client_id=m.client_id and b.enabled
  join public.clients c on c.id=m.client_id and c.status in('active','launching')
   join public.crm_lite_settings s on s.client_id=m.client_id
   where m.client_id=p_client and m.auth_user_id=auth.uid() and m.active and connect_baseline_private.bhg_staff_member_valid(m.id)
     and m.role in('owner','manager') and s.enabled and s.workspace_enabled
   for share of m,s,b,c;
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
      and m.client_id=p_client and m.active and m.auth_user_id is not null and connect_baseline_private.bhg_staff_member_valid(m.id) and m.role in('owner','manager','rep')
      for share;
    if not found then raise exception 'staff_assignment_unavailable' using errcode='42501'; end if;
  end if;
  insert into connect_baseline_private.lead_assignments(inquiry_id,client_id,revision,request_id,expected_revision,assigned_member_id,actor_member_id)
   values(p_inquiry,p_client,p_expected+1,p_request,p_expected,p_assignee,actor_id);
  return jsonb_build_object('revision',p_expected+1,'current_revision',p_expected+1,'duplicate',false);
end $function$;
