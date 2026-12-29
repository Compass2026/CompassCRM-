\set ON_ERROR_STOP on
-- Synthetic-only: actual DB durability, privileges and transport/consent split.
insert into connect_service_sms_private.bindings(id,tenant,account_sid,service_sid,number,inbound_url,status_url,inbound_enabled)
values ('00000000-0000-4000-b010-000000000001','compass-agency','AC'||repeat('a',32),'MG'||repeat('b',32),'+12025550101','https://example.invalid/inbound','https://example.invalid/status',true),
 ('00000000-0000-4000-b010-000000000002','foreign-synthetic','AC'||repeat('c',32),'MG'||repeat('d',32),'+12025550102','https://example.invalid/inbound','https://example.invalid/status',true);
do $$begin
 if has_table_privilege('authenticated','connect_service_sms_private.inbound','select') or
    has_table_privilege('service_role','connect_service_sms_private.inbound','insert') or
    has_function_privilege('authenticated','public.connect_service_sms_rehearsal_inbound(jsonb)','execute') or
    has_function_privilege('anon','public.connect_service_sms_rehearsal_inbox(uuid)','execute') or
    has_function_privilege('authenticated','public.connect_service_sms_rehearsal_claim(text,uuid)','execute') then
  raise exception 'unexpected service SMS privilege';
 end if;
end$$;
set session authorization authenticator;
set role service_role;
do $$
declare p jsonb:=jsonb_build_object('bindingId','00000000-0000-4000-b010-000000000001','tenant','compass-agency',
 'accountSid','AC'||repeat('a',32),'serviceSid','MG'||repeat('b',32),'sid','SM'||repeat('1',32),'from','+12025550110',
 'to','+12025550101','body','Synthetic appointment','keyword',null,'keywordConfirmed',false);
begin
 perform public.connect_service_sms_rehearsal_inbound(p);
 perform public.connect_service_sms_rehearsal_inbound(p);
 begin perform public.connect_service_sms_rehearsal_inbound(p||'{"body":"conflicting"}');raise exception 'duplicate SID changed body';exception when invalid_parameter_value then null;end;
 begin perform public.connect_service_sms_rehearsal_inbound(p||'{"tenant":"foreign-synthetic"}');raise exception 'cross tenant write';exception when insufficient_privilege then null;end;
 begin perform public.connect_service_sms_rehearsal_inbound(p||'{"to":"+12025550102"}');raise exception 'wrong destination write';exception when insufficient_privilege then null;end;
 perform public.connect_service_sms_rehearsal_inbound(p||jsonb_build_object('bindingId','00000000-0000-4000-b010-000000000002',
 'tenant','foreign-synthetic','accountSid','AC'||repeat('c',32),'serviceSid','MG'||repeat('d',32),'to','+12025550102','body','Foreign synthetic'));
end$$;
reset role;
set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
do $$declare a constant uuid:='00000000-0000-4000-b010-000000000001'; r jsonb;
begin
 r:=public.connect_service_sms_rehearsal_inbox(a);
 if jsonb_array_length(r->'inbound')<>1 or r->'inbound'->0->>'body'<>'Synthetic appointment' then raise exception 'inbound dedup/scope failed';end if;
 begin perform public.connect_service_sms_rehearsal_inbox('00000000-0000-4000-b010-000000000002');raise exception 'foreign inbox visible';exception when insufficient_privilege then null;end;
 begin perform public.connect_service_sms_rehearsal_approve(a,'+12025550110','00000000-0000-4000-c010-000000000001','Appointment reply');raise exception 'inbound alone enrolled consent';exception when insufficient_privilege then null;end;
 perform public.connect_service_sms_rehearsal_written(a,'+12025550110','00000000-0000-4000-d010-000000000001',clock_timestamp(),'synthetic written consent 1');
 perform public.connect_service_sms_rehearsal_approve(a,'+12025550110','00000000-0000-4000-c010-000000000001','Appointment reply');
end$$;
reset role;
set role service_role;
do $$begin
 if public.connect_service_sms_rehearsal_claim('compass-agency','00000000-0000-4000-c010-000000000001')->>'kind'<>'blocked' then raise exception 'default send enabled';end if;
end$$;
reset session authorization;
-- Rehearsal only: manually verified/enable synthetic sender, no real provider.
update connect_service_sms_private.bindings set sender_verified=true,send_enabled=true where tenant='compass-agency';
set session authorization authenticator;
set role service_role;
do $$declare i constant uuid:='00000000-0000-4000-c010-000000000001';p jsonb;
begin
 if public.connect_service_sms_rehearsal_claim('foreign-synthetic',i)->>'kind'<>'blocked' then raise exception 'foreign claim accepted';end if;
 p:=public.connect_service_sms_rehearsal_claim('compass-agency',i);
 if p->>'kind'<>'claimed' or p->'intent'->>'body'<>'Appointment reply' then raise exception 'claim did not bind approved intent';end if;
 perform public.connect_service_sms_rehearsal_finish('compass-agency',i,'uncertain',null,null);
 if public.connect_service_sms_rehearsal_claim('compass-agency',i)->>'kind'<>'already_claimed' then raise exception 'uncertain retried';end if;
end$$;
reset role;set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
select public.connect_service_sms_rehearsal_approve('00000000-0000-4000-b010-000000000001','+12025550110','00000000-0000-4000-c010-000000000002','Second approved appointment reply');
reset role;set role service_role;
do $$declare p jsonb:=jsonb_build_object('bindingId','00000000-0000-4000-b010-000000000001','tenant','compass-agency',
 'accountSid','AC'||repeat('a',32),'serviceSid','MG'||repeat('b',32),'from','+12025550110','to','+12025550101','keywordConfirmed',true);
 i constant uuid:='00000000-0000-4000-c010-000000000002';
begin
 perform public.connect_service_sms_rehearsal_inbound(p||jsonb_build_object('sid','SM'||repeat('2',32),'body','STOP','keyword','STOP'));
 perform public.connect_service_sms_rehearsal_inbound(p||jsonb_build_object('sid','SM'||repeat('3',32),'body','START','keyword','START'));
 if public.connect_service_sms_rehearsal_claim('compass-agency',i)->>'kind'<>'blocked' then raise exception 'START revived consent/old approval';end if;
end$$;
reset role;set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
do $$declare a constant uuid:='00000000-0000-4000-b010-000000000001';
begin
 begin perform public.connect_service_sms_rehearsal_written(a,'+12025550110','00000000-0000-4000-d010-000000000002',clock_timestamp()-interval '1 day','stale evidence');raise exception 'stale reconsent accepted';exception when insufficient_privilege then null;end;
 perform public.connect_service_sms_rehearsal_written(a,'+12025550110','00000000-0000-4000-d010-000000000003',clock_timestamp(),'fresh synthetic written re-consent');
 perform public.connect_service_sms_rehearsal_approve(a,'+12025550110','00000000-0000-4000-c010-000000000003','Fresh explicit appointment reply');
end$$;
reset role;set role service_role;
do $$declare p jsonb:=jsonb_build_object('bindingId','00000000-0000-4000-b010-000000000001','tenant','compass-agency',
 'accountSid','AC'||repeat('a',32),'serviceSid','MG'||repeat('b',32),'from','+12025550101','to','+12025550110','sid','SM'||repeat('9',32));
 i constant uuid:='00000000-0000-4000-c010-000000000003';
begin
 if public.connect_service_sms_rehearsal_claim('compass-agency','00000000-0000-4000-c010-000000000002')->>'kind'<>'blocked' then raise exception 'old approval revived after written reconsent';end if;
 if public.connect_service_sms_rehearsal_claim('compass-agency',i)->>'kind'<>'claimed' then raise exception 'new written consent not honored';end if;
 -- Real asynchronous ordering: callback arrives before the REST response.
 perform public.connect_service_sms_rehearsal_receipt(p||'{"status":"delivered","errorCode":null}');
 perform public.connect_service_sms_rehearsal_receipt(p||'{"status":"accepted","errorCode":null}');
 perform public.connect_service_sms_rehearsal_receipt(p||'{"status":"delivered","errorCode":null}');
 begin perform public.connect_service_sms_rehearsal_finish('foreign-synthetic',i,'accepted','SM'||repeat('9',32),null);raise exception 'foreign finish accepted';exception when insufficient_privilege then null;end;
 perform public.connect_service_sms_rehearsal_finish('compass-agency',i,'accepted','SM'||repeat('9',32),null);
 -- A signed receipt for another remote phone never attaches to this intent.
 perform public.connect_service_sms_rehearsal_receipt(p||'{"status":"failed","to":"+12025550111","errorCode":"30003"}');
end$$;
reset role;set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
do $$declare j jsonb;begin
 select value into j from jsonb_array_elements(public.connect_service_sms_rehearsal_inbox('00000000-0000-4000-b010-000000000001')->'outbound')
 where value->>'intentId'='00000000-0000-4000-c010-000000000003';
 if j->>'delivery'<>'delivered' or jsonb_array_length(j->'receipts')<>2 then raise exception 'receipt reconciliation incorrect: %',j;end if;
end$$;
reset role;set role service_role;
select public.connect_service_sms_rehearsal_receipt(jsonb_build_object('bindingId','00000000-0000-4000-b010-000000000001','tenant','compass-agency','accountSid','AC'||repeat('a',32),
 'serviceSid','MG'||repeat('b',32),'from','+12025550101','to','+12025550110','sid','SM'||repeat('9',32),'status','failed','errorCode','21610'));
reset role;set role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a000-000000000001"}',false);
do $$declare j jsonb;begin
 select value into j from jsonb_array_elements(public.connect_service_sms_rehearsal_inbox('00000000-0000-4000-b010-000000000001')->'outbound')
 where value->>'intentId'='00000000-0000-4000-c010-000000000003';
 if j->>'delivery'<>'conflict' then raise exception 'conflicting terminal receipt hidden';end if;
 begin perform public.connect_service_sms_rehearsal_approve('00000000-0000-4000-b010-000000000001','+12025550110','00000000-0000-4000-c010-000000000004','Provider STOP blocked');raise exception '21610 did not revoke consent';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claims','{"role":"authenticated","sub":"00000000-0000-4000-a010-000000000099"}',false);
do $$begin
 begin perform public.connect_service_sms_rehearsal_inbox('00000000-0000-4000-b010-000000000001');raise exception 'non-admin inbox visible';exception when insufficient_privilege then null;end;
end$$;
reset session authorization;
do $$begin
 if (select count(*) from connect_service_sms_private.inbound where tenant='compass-agency')<>3 or
    (select count(*) from connect_service_sms_private.written_evidence)<>2 or
    not exists(select 1 from connect_service_sms_private.recipients where tenant='compass-agency' and transport_blocked and written_id is null) then
  raise exception 'unexpected final persistence';
 end if;
end$$;
\echo Compass Connect synthetic service SMS durability / consent / scope rehearsal passed
