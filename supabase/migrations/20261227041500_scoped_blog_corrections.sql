-- Private, per-blog assignment of an editorial source or a repair request.
-- Only an operator can prepare rows. Admin review is still required for release.
create table blog_media.corrections(
 draft_id uuid primary key references public.content_drafts(id),
 client_id uuid not null,service_id uuid not null,site_id uuid not null,
 draft_version int not null,review_hash text not null,scheduled_at timestamptz not null,
 authority text not null check(length(authority)>20),
 workspace_id uuid,workspace_version int,claim_id uuid references public.claims(id),
 claim_text text,source_url text,
 previous_publication uuid unique references public.blog_publications(id),
 replacement_keyword uuid references public.keywords(id),
 replacement_id uuid unique references public.content_drafts(id),
 prepared_by uuid, prepared_at timestamptz, revoked_at timestamptz,
 transition_extra boolean not null default false,
 check(num_nonnulls(claim_id,previous_publication,replacement_keyword)=1),
 check(claim_id is null or (num_nonnulls(claim_text,source_url,workspace_id,workspace_version)=4 and source_url like 'https://%')),
 check(not transition_extra or claim_id is not null)
);
alter table blog_media.corrections enable row level security;
revoke all on blog_media.corrections from public,anon,authenticated,service_role;
grant select on blog_media.corrections to authenticated,service_role;
create policy team_read on blog_media.corrections for select to authenticated using((select public.is_team()));
create policy worker_read on blog_media.corrections for select to service_role using(current_user='service_role');

-- Live claim status, text, source and the original service/brand binding must all match.
create view blog_media.blog_sources with (security_invoker=true) as
 select r.draft_id,r.client_id,r.service_id,r.workspace_id,r.workspace_version,c.id,c.claim,c.status,c.source
 from blog_media.corrections r join public.claims c on c.id=r.claim_id and c.client_id=r.client_id
 join public.content_drafts d on d.id=r.draft_id and d.client_id=r.client_id and d.service_id=r.service_id and d.deliverable='blog'
 join public.client_brand_workspaces w on w.id=r.workspace_id and w.version=r.workspace_version
  and w.client_id=r.client_id and w.blog_site_id=r.site_id and w.status='approved' and r.service_id=any(w.service_ids)
 where r.revoked_at is null and c.claim=r.claim_text and c.source=r.source_url and c.status='sourced'
   and to_jsonb(c)->'superseded_by'='null'::jsonb;
revoke all on blog_media.blog_sources from public,anon,authenticated,service_role;
grant select on blog_media.blog_sources to authenticated,service_role;

-- Explicit admin preparation only. No approval, publication or new task here.
create function public.prepare_blog_correction(p_draft uuid,p_hash text,p_time timestamptz)
returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
 r blog_media.corrections; d content_drafts; n content_drafts; k keywords; p blog_publications;
 prev text:=coalesce(current_setting('compass.content_draft_system',true),'');
begin
 if not (post_caller_is_human() is true and is_team_admin() is true) then raise exception 'Signed-in admin required' using errcode='42501'; end if;
 select * into strict r from blog_media.corrections where draft_id=p_draft and revoked_at is null and prepared_at is null
   and scheduled_at=p_time and scheduled_at>now()+interval '15 minutes' and review_hash=p_hash
   and claim_id is null for update;
 select * into strict d from content_drafts where id=p_draft and version=r.draft_version and client_id=r.client_id
   and service_id=r.service_id and deliverable='blog' and superseded_by is null for update;
 if content_draft_review_hash(d) is distinct from r.review_hash
  or content_site_destination(d.client_id,d.service_id)->>'site_id' is distinct from r.site_id::text
  or exists(select from tasks where id in (d.source_task_id,d.request_task_id)
    and (claimed_by ilike '%tyson%' or status<>'done'))
  or exists(select from blog_publications b where b.client_id=d.client_id and b.status<>'cancelled'
    and b.id is distinct from r.previous_publication and (b.draft_id=d.id or (b.snapshot->'destination'->>'site_id'=r.site_id::text
     and (b.scheduled_at=r.scheduled_at or b.snapshot->>'slug'=d.slug)))) then raise exception 'Draft, reservation or ownership changed'; end if;
 if r.previous_publication is not null then
  select * into strict p from blog_publications where id=r.previous_publication and draft_id=d.id and status='queued'
    and draft_version=d.version and scheduled_at=r.scheduled_at and release_hash=d.approved_hash and snapshot=d.approved_snapshot
    and commit_sha is null and published_at is null and published_url is null and coalesce(evidence,'{}')='{}' for update;
  perform 1 from content_posts where id=d.final_content_post_id and client_id=d.client_id and status='approved'
      and published_at is null and url is null for update;
  if not found or d.status<>'approved' or not exists(select from content_plan_items where id=d.plan_item_id
    and content_post_id=d.final_content_post_id and output_url is null and hold is null and retired_at is null
    and not_delivered_at is null) then raise exception 'Original article changed'; end if;
  perform blog_publication_cancel(p.id);
  update content_drafts set status='draft' where id=d.id returning * into strict n;
 else
  if d.status<>'draft' or d.final_content_post_id is not null or d.plan_item_id is not null or d.request_task_id is not null
   or d.source_task_id is not null or d.approved_version is not null or d.brief->>'intake' is null
   or exists(select from content_posts where client_id=d.client_id and (lower(title)=lower(d.title) or rtrim(url,'/') like '%/'||d.slug))
   or exists(select from content_drafts where client_id=d.client_id and id<>d.id and slug=d.slug) then raise exception 'Not an isolated intake draft'; end if;
  select * into strict k from keywords where id=r.replacement_keyword and client_id=d.client_id and service_id=d.service_id
   and target_url=d.target_url and is_active and not is_tracked and not is_money and source='blog_intake'
   and intent=d.search_intent for share;
  if core_keyword_eligibility(d.client_id,null,k.id,k.service_id,'blog') is not null then raise exception 'Keyword not eligible'; end if;
  perform set_config('compass.content_draft_system','on',true);
  insert into content_drafts(client_id,deliverable,status,topic,primary_keyword,keyword_id,search_intent,service_id,target_url,
    request_note,requested_by,brief,runtime,title,body_markdown)
  values(d.client_id,'blog','draft',d.topic,k.keyword,k.id,k.intent,d.service_id,d.target_url,
    d.request_note||' Replacement question for '||d.id,task_actor(),d.brief,'Compass blog intake',d.title,d.body_markdown)
  returning * into strict n;
  perform set_config('compass.content_draft_system',prev,true);
  update content_drafts set slug=d.slug,h1=d.h1,tldr=d.tldr,meta_title=d.meta_title,meta_description=d.meta_description,
   internal_links=d.internal_links,outline=d.outline,cta=d.cta,hero_asset_id=d.hero_asset_id,hero_alt=d.hero_alt
   where id=n.id returning * into strict n;
  if n.hero_asset_id is distinct from d.hero_asset_id or n.body_hash is distinct from d.body_hash
   or n.status<>'draft' or n.approved_version is not null then raise exception 'Replacement did not match'; end if;
  perform content_draft_supersede(d.id,n.id,'Replace a locked keyword with the customer question for this article.');
 end if;
 update blog_media.corrections set prepared_at=now(),prepared_by=task_actor(),replacement_id=n.id where draft_id=d.id;
 return n.id;
end $$;
revoke all on function public.prepare_blog_correction(uuid,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.prepare_blog_correction(uuid,text,timestamptz) to authenticated;
CREATE OR REPLACE FUNCTION public.client_intelligence_for_content(p_client_id uuid, p_service_id uuid, p_keyword_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare i jsonb; b client_brand_workspaces; host text;
begin
  i := client_intelligence_input(p_client_id);
  if not exists (select 1 from client_brand_workspaces where client_id = p_client_id) then
    return i || jsonb_build_object('owner_context', keyword_owner_context(p_client_id, null));
  end if;
  select * into b from client_brand_workspaces where client_id = p_client_id and p_service_id = any(service_ids);
  if b.id is null and p_service_id is null and p_keyword_id is not null then
    select * into b from client_brand_workspaces where id = core_site_of_keyword(p_client_id, p_keyword_id);
  end if;
  if b.id is null then raise exception 'Select a service assigned to a brand (or a keyword of one brand site) before drafting' using errcode = '23514'; end if;
  host := core_url_host(b.website_url);
  i := jsonb_set(i, '{client}', i->'client' || jsonb_build_object('name', b.name, 'phone', b.phone, 'website_url', b.website_url));
  i := jsonb_set(i, '{brand}', jsonb_build_object('positioning', b.positioning, 'voice_tone', b.voice_tone, 'audience', b.audience,
    'differentiators', b.differentiators, 'ai_guidance', b.ai_guidance, 'words_we_use', b.words_we_use,
    'words_we_avoid', b.words_we_avoid, 'content_pillars', b.content_pillars, 'tagline', b.tagline));
  i := jsonb_set(i, '{board}', jsonb_build_object('id', b.id, 'version', b.version, 'status', b.status, 'hard_rules', b.hard_rules, 'standing_cta', b.standing_cta));
  i := jsonb_set(i, '{services}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i->'services') x where (x->>'id')::uuid = any(b.service_ids)), '[]'));
  i := jsonb_set(i, '{keywords}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i->'keywords') x
                                             where core_site_of_keyword(p_client_id, (x->>'id')::uuid) = b.id), '[]'));
  i := jsonb_set(i, '{claims}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i->'claims') x where (x->>'id')::uuid = any(b.claim_ids)), '[]'));
  i := jsonb_set(i, '{assets}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i->'assets') x where (x->>'id')::uuid = any(b.asset_ids)), '[]'));
  i := jsonb_set(i, '{offers}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i->'offers') x where (x->>'service_id')::uuid = any(b.service_ids)), '[]'));
  -- A brand site's page groups are the ones on its host (page_groups has no site column).
  i := jsonb_set(i, '{pageGroups}', coalesce((select jsonb_agg(x) from jsonb_array_elements(i->'pageGroups') x
                                               where core_url_host(x->>'target_url') = host), '[]'));
  -- Article-only references are separate from shared brand and social claims.
  if exists(select from blog_media.blog_sources x where x.workspace_id=b.id and x.service_id=p_service_id) then
    i:=i||jsonb_build_object('blog_sources',(select jsonb_agg(to_jsonb(x) order by x.draft_id)
      from blog_media.blog_sources x where x.workspace_id=b.id and x.service_id=p_service_id));
  end if;
  return i || jsonb_build_object('workspace', jsonb_build_object('id', b.id, 'version', b.version, 'facebook_account_id', b.facebook_account_id),
                                 'owner_context', keyword_owner_context(p_client_id, b.id));
end $function$;
CREATE OR REPLACE FUNCTION public.content_draft_problems(d content_drafts)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v text[] := '{}';
  v_claims int;
  v_unusable int;
begin
  if not exists (select 1 from keywords k where k.id = d.keyword_id and k.client_id = d.client_id and k.is_active
      and k.keyword = d.primary_keyword and k.intent = d.search_intent
      and k.service_id is not distinct from d.service_id) then
    v := v || 'The governed keyword or its mapping changed; create a new request from the current keyword list.'::text;
  end if;
  if nullif(btrim(coalesce(d.title, '')), '') is null then v := v || 'A title is required.'::text; end if;
  if d.slug is null then v := v || 'A slug is required.'::text; end if;
  if nullif(btrim(coalesce(d.meta_title, '')), '') is null then v := v || 'A meta title is required.'::text;
  elsif length(d.meta_title) > 70 then v := v || 'The meta title is over 70 characters.'::text; end if;
  if nullif(btrim(coalesce(d.meta_description, '')), '') is null then v := v || 'A meta description is required.'::text;
  elsif length(d.meta_description) > 170 then v := v || 'The meta description is over 170 characters.'::text; end if;
  if nullif(btrim(coalesce(d.h1, '')), '') is null then v := v || 'An H1 is required.'::text; end if;
  if nullif(btrim(coalesce(d.body_markdown, '')), '') is null then v := v || 'The body is empty.'::text;
  elsif d.deliverable = 'blog' and coalesce(d.word_count, 0) < 300 then v := v || 'A blog body is at least 300 words.'::text; end if;
  select count(*) filter (where cl.status::text = 'confirmed' or (cl.status::text = 'sourced' and nullif(btrim(coalesce(cl.source, '')), '') is not null)),
         count(*) filter (where not (cl.status::text = 'confirmed' or (cl.status::text = 'sourced' and nullif(btrim(coalesce(cl.source, '')), '') is not null)))
    into v_claims, v_unusable
    from content_draft_claims dc join claims cl on cl.id = dc.claim_id where dc.draft_id = d.id;
  if v_unusable > 0 then
    v := v || format('%s linked claim(s) are not confirmed or sourced with a source.', v_unusable);
  end if;
  if coalesce(d.search_intent, 'informational') <> 'navigational' and v_claims = 0 then
    v := v || 'The draft needs at least one confirmed or sourced claim linked.'::text;
  end if;
  -- blog_tldr_v1: drafts briefed under the TL;DR rule need one; older drafts are unchanged.
  if d.deliverable = 'blog' and coalesce((d.brief->'tldr'->>'required')::boolean, false)
     and nullif(btrim(coalesce(d.tldr, '')), '') is null then
    v := v || 'A TL;DR is required under the title of this blog.'::text;
  end if;
  v := v || brand_content_problems(d.client_id,d.service_id,d.brief);
  if exists(select 1 from client_brand_workspaces where client_id=d.client_id) and exists(
    select 1 from content_draft_claims dc where dc.draft_id=d.id and not exists(
      select 1 from client_brand_workspaces b where b.client_id=d.client_id and d.service_id=any(b.service_ids) and dc.claim_id=any(b.claim_ids))
      and not exists(select from blog_media.blog_sources x where x.draft_id=d.id and x.id=dc.claim_id
         and x.client_id=d.client_id and x.service_id=d.service_id)) then
    v:=v||'A claim is not assigned to this brand.'::text;
  end if;
  return v;
end $function$;
CREATE OR REPLACE FUNCTION public.blog_publication_has_room(p_client_id uuid, p_service_id uuid, p_month date DEFAULT NULL::date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare month date := date_trunc('month', coalesce(p_month, (now() at time zone 'America/Chicago')::date))::date;
  bid uuid; multi boolean; t record; inflight int;
begin
  if (select s.id from client_delivery_standard(p_client_id, month) s) is null then
    return exists(select 1 from client_quota_usage(p_client_id, month) q where q.service_key = 'blog_posts' and q.allocation > q.completed +
      (select count(*) from blog_publications x where x.client_id = p_client_id and x.status in ('publishing', 'uncertain')));
  end if;
  multi := exists(select 1 from client_brand_workspaces where client_id = p_client_id);
  select id into bid from client_brand_workspaces where client_id = p_client_id and p_service_id = any(service_ids);
  if multi and bid is null then return false; end if;
  select * into t from delivery_targets(p_client_id, month) d
  where d.deliverable = 'blog_posts' and d.unit_kind in ('brand', 'client') and d.brand_workspace_id is not distinct from bid;
  select count(*) into inflight from blog_publications x join content_drafts d on d.id = x.draft_id
  where x.client_id = p_client_id and x.status in ('publishing', 'uncertain')
    and (not multi or exists(select 1 from client_brand_workspaces w where w.id = bid and d.service_id = any(w.service_ids)));
  -- Count a completed production deployment awaiting verification against
  -- its own month. Preserve every lease and every unresolved write.
  select inflight-count(*) into inflight from blog_publications x join content_drafts d on d.id=x.draft_id
    where x.client_id=p_client_id and x.status='uncertain' and x.commit_sha is not null
    and x.last_error='Production deployment exists; the complete live article is not yet verified.'
    and x.evidence->>'deployment_state'='READY' and x.evidence->>'deployment_target'='production'
    and x.evidence->>'commit_sha'=x.commit_sha and x.scheduled_at < month::timestamp at time zone 'America/Chicago'
    and x.lease_expires_at < month::timestamp at time zone 'America/Chicago'
    and (not multi or exists(select from client_brand_workspaces w where w.id=bid and d.service_id=any(w.service_ids)));
  -- Only a specifically authorized, delivered extra in the first partial
  -- weekly month is supplemental. Keep the recurring standard intact.
  if multi and client_weekly_first_week(p_client_id)>month and client_weekly_first_week(p_client_id)<month+interval '1 month'
   and exists(select from blog_media.corrections r join blog_media.blog_sources a using(draft_id)
     join blog_publications p on p.draft_id=r.draft_id and p.scheduled_at=r.scheduled_at
     join content_drafts d on d.id=p.draft_id join content_posts cp on cp.id=d.final_content_post_id
     where r.client_id=p_client_id and r.workspace_id=bid and r.transition_extra and p.status='published'
     and cp.status='published' and cp.published_at>=month and cp.published_at<month+interval '1 month'
     and date_trunc('month',r.scheduled_at at time zone 'America/Chicago')::date=month) then
    return coalesce(t.target,0)+1>coalesce(t.completed,0)+inflight;
  end if;
  return coalesce(t.target, 0) > coalesce(t.completed, 0) + inflight;
end $function$;
