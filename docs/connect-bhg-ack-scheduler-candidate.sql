-- Dedicated short-lived scheduler tokens; no permanent HTTP secret in pg_net.
-- The owner-only cron issuer has no caller-supplied destination and never
-- stores a raw token. The worker's service-only consumer is one-shot.
create table connect_baseline_private.website_ack_scheduler_settings(
 client_id uuid primary key references public.clients(id), source_id uuid not null,
 enabled boolean not null default false, effective_from timestamptz not null
);
create table connect_baseline_private.website_ack_scheduler_tokens(
 id uuid primary key default gen_random_uuid(),client_id uuid not null references connect_baseline_private.website_ack_scheduler_settings(client_id),
 token_digest bytea not null unique,issued_at timestamptz not null,expires_at timestamptz not null,
 consumed_at timestamptz,request_id bigint
);
alter table connect_baseline_private.website_ack_scheduler_settings enable row level security;
alter table connect_baseline_private.website_ack_scheduler_tokens enable row level security;
revoke all on connect_baseline_private.website_ack_scheduler_settings,connect_baseline_private.website_ack_scheduler_tokens from public,anon,authenticated,service_role;
create function connect_baseline_private.website_ack_schedule_issue(p_client uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare cfg connect_baseline_private.website_ack_scheduler_settings%rowtype; d connect_baseline_private.website_ack_dispatch_settings%rowtype; raw_token text; anon_key text; token_id uuid; v_request_id bigint;
begin
 if public.communication_caller() not in ('owner','superuser') then raise exception 'scheduler_owner_only' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('compass.bhg_ack_scheduler:'||p_client::text,0));
 select * into cfg from connect_baseline_private.website_ack_scheduler_settings where client_id=p_client and enabled for share;
 select * into d from connect_baseline_private.website_ack_dispatch_settings where client_id=p_client and enabled and sender_verified_until>clock_timestamp() for share;
 if cfg.client_id is null or d.client_id is null or d.source_ids<>array[cfg.source_id]::uuid[] or d.effective_from<cfg.effective_from then return jsonb_build_object('state','disabled');end if;
 if exists(select 1 from connect_baseline_private.website_ack_scheduler_tokens t where t.client_id=p_client and t.expires_at>clock_timestamp()) then return jsonb_build_object('state','prior_in_progress');end if;
 if not exists(select 1 from connect_baseline_private.website_automation_reviews r join public.inquiries i on i.id=r.inquiry_id and i.client_id=r.client_id join connect_baseline_private.website_automation_settings w on w.client_id=r.client_id and w.enabled and w.ack_template_version=d.template_version where r.client_id=p_client and i.source_id=cfg.source_id and i.status='new' and r.category='customer_inquiry' and r.ack_intent and r.receipt_at>=d.effective_from and r.classified_at>=d.effective_from and r.receipt_at>=clock_timestamp()-interval '60 minutes' and not exists(select 1 from connect_baseline_private.website_ack_dispatch_attempts a where a.client_id=r.client_id and a.inquiry_id=r.inquiry_id) and connect_baseline_private.website_automation_ack_reason(r.client_id,r.inquiry_id,r.receipt_at)='inert_intent_only') then return jsonb_build_object('state','idle');end if;
 anon_key:=public.get_secret('SUPABASE_ANON_KEY');if anon_key is null or length(anon_key)<40 then return jsonb_build_object('state','unavailable');end if;
 raw_token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into connect_baseline_private.website_ack_scheduler_tokens(client_id,token_digest,issued_at,expires_at) values(p_client,extensions.digest(raw_token,'sha256'),clock_timestamp(),clock_timestamp()+interval '90 seconds') returning id into token_id;
 v_request_id:=net.http_post(url:='https://iokcopiyzajigvhwexhe.supabase.co/functions/v1/bhg-website-ack-worker-candidate',body:='{}'::jsonb,headers:=jsonb_build_object('Authorization','Bearer '||anon_key,'apikey',anon_key,'Content-Type','application/json','x-compass-ack-schedule-token',raw_token),timeout_milliseconds:=55000);
 update connect_baseline_private.website_ack_scheduler_tokens t set request_id=v_request_id where t.id=token_id;
 return jsonb_build_object('state','scheduled','request_id',v_request_id);
end $$;
revoke all on function connect_baseline_private.website_ack_schedule_issue(uuid) from public,anon,authenticated,service_role;
create function public.connect_bhg_website_ack_schedule_consume(p_client uuid,p_token text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare cfg connect_baseline_private.website_ack_scheduler_settings%rowtype; d connect_baseline_private.website_ack_dispatch_settings%rowtype;
begin
 if public.communication_caller()<>'service' then raise exception 'scheduler_service_only' using errcode='42501';end if;
 if coalesce(p_token,'') !~ '^[0-9a-f]{64}$' then return jsonb_build_object('allowed',false);end if;
 select * into cfg from connect_baseline_private.website_ack_scheduler_settings where client_id=p_client and enabled for share;
 select * into d from connect_baseline_private.website_ack_dispatch_settings where client_id=p_client and enabled and sender_verified_until>clock_timestamp() for share;
 if cfg.client_id is null or d.client_id is null or d.source_ids<>array[cfg.source_id]::uuid[] or d.effective_from<cfg.effective_from then return jsonb_build_object('allowed',false);end if;
 update connect_baseline_private.website_ack_scheduler_tokens set consumed_at=clock_timestamp() where client_id=p_client and token_digest=extensions.digest(p_token,'sha256') and consumed_at is null and issued_at>=cfg.effective_from and expires_at>clock_timestamp();
 return jsonb_build_object('allowed',found);
end $$;
revoke all on function public.connect_bhg_website_ack_schedule_consume(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.connect_bhg_website_ack_schedule_consume(uuid,text) to service_role;
