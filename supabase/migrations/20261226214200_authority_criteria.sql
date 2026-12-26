-- Only applies to participants after explicit rollout. Never regrade or
-- unschedule a previously approved post. The reviewer cannot type a score.
set local lock_timeout='3s';
alter table public.authority_quality add column criteria jsonb;
alter table public.authority_rollout add column backup_approver uuid references public.team_members;
alter table public.authority_rollout add constraint different_approvers check(backup_approver<>approver);
create table public.authority_document_quality (
 id uuid primary key default gen_random_uuid(),
 draft_id uuid not null references public.content_drafts on delete cascade,
 fingerprint text not null, score integer not null check(score between 0 and 100),
 criteria jsonb not null, evidence text not null check(length(btrim(evidence)) between 6 and 1000),
 checked_by uuid not null references public.team_members, checked_at timestamptz not null default clock_timestamp()
);
alter table public.authority_document_quality enable row level security;
revoke all on public.authority_document_quality from public,anon,authenticated,service_role;
grant select on public.authority_document_quality to authenticated;
create policy document_qa_read on public.authority_document_quality for select to authenticated using ((select public.is_team()));

create function public.authority_points(r jsonb) returns integer
language plpgsql immutable set search_path=pg_catalog as $$
declare k text; n integer:=60;
begin
 if jsonb_typeof(r) is distinct from 'object' or r-array['rights','accuracy','clarity','local','action']::text[]<>'{}'::jsonb
   then raise exception 'Use the five review criteria.'; end if;
 foreach k in array array['rights','accuracy','clarity','local','action'] loop
   if jsonb_typeof(r->k) is distinct from 'boolean' then raise exception 'Missing criterion %',k; end if;
   if (r->>k)::boolean then n:=n+8; end if;
 end loop;
 if not (r->>'rights')::boolean or not (r->>'accuracy')::boolean then return 0; end if;
 return n;
end $$;

-- A conservative automatic typo and adjacent-word check. Human proofreading
-- remains part of the rubric, especially for names and technical terms.
create function public.authority_text_check(body text) returns void
language plpgsql immutable set search_path=pg_catalog as $$
begin
 if nullif(btrim(body),'') is null or body ~* '\m(teh|recieve|occured|seperate|definately|adress|buisness|servcies|plubming|accomodate|wichitia|profesional)\M'
    or body ~* '\m([a-z]{3,})[[:space:]]+\1\M'
   then raise exception 'Proofread the copy before grading.'; end if;
end $$;

create function public.authority_media_check(digest text,w integer,h integer,pid uuid,did uuid) returns void
language plpgsql set search_path=public,pg_temp as $$
begin
 if digest is null or digest !~ '^[0-9a-f]{64}$' or
    (least(coalesce(w,0),coalesce(h,0))<250 and not exists(select from social_posts s
      where s.id=pid and s.authority_reel_hash=digest and w is null and h is null)) then
   raise exception 'Missing file hash or insufficient verified dimensions.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('authority-media:'||digest,0));
 if exists(select from social_posts x where x.id is distinct from pid and x.authority_reel_hash=digest)
    or exists(select from post_assets x left join creative_assets y on y.id=x.creative_asset_id
        left join brand_assets z on z.id=x.brand_asset_id
        where x.post_id is distinct from pid and coalesce(x.content_hash,y.content_hash,z.content_hash)=digest)
    or exists(select from content_drafts d join brand_assets z on z.id=d.hero_asset_id
        where d.id is distinct from did and d.status<>'superseded' and z.content_hash=digest)
    then raise exception 'This file already appears on another deliverable.'; end if;
end $$;

create function public.authority_social_check(p social_posts,i content_plan_items) returns void
language plpgsql set search_path=public,pg_temp as $$
declare issue text; asset record; brand uuid:=i.brand_workspace_id;
begin
 if i.authority_format is null and i.brand_workspace_id is null then
   select q.brand_id into brand from authority_program_checks q where q.client_id=p.client_id and q.account_id=p.social_account_id
     and q.channel=p.platform::text and exists(select from core_keyword_lists k where k.client_id=p.client_id and k.status='approved'
       and k.brand_workspace_id is not distinct from q.brand_id and p.keyword_id=any(k.keyword_ids)) limit 1;
 end if;
 issue:=coalesce(authority_program_issue(p.client_id,brand,p.platform::text,p.social_account_id),
   core_keyword_eligibility(p.client_id,brand,p.keyword_id,p.service_id),core_market_problem(p.client_id,p.social_account_id,p.keyword_id));
 if issue is not null then raise exception '%',issue; end if;
 if p.keyword_id is null or p.service_id is null or cardinality(social_post_grounding_problems(p))>0
   then raise exception 'Resolve keyword, claim or service evidence.'; end if;
 perform authority_text_check(p.copy);
 if i.authority_format='reel' then
   -- Exact byte and track checks also run in the calendar and publisher.
   perform authority_media_check(p.authority_reel_hash,null,null,p.id,null);
 else
   select coalesce(a.content_hash,c.content_hash,b.content_hash) digest,coalesce(c.width,b.width) w,coalesce(c.height,b.height) h
     into strict asset from post_assets a left join brand_assets b on b.id=a.brand_asset_id
      left join creative_assets c on c.id=a.creative_asset_id where a.post_id=p.id;
   perform authority_media_check(asset.digest,asset.w,asset.h,p.id,null);
 end if;
end $$;

create function public.authority_approve_actor() returns boolean
language sql stable set search_path=public,pg_temp as $$
 select post_caller_is_human() and exists(select from authority_rollout r where task_actor() in (r.approver,r.backup_approver))
$$;

-- Match the visible version before any grading. This path covers unslotted
-- social content as well as blogs and page refreshes in the managed pilot.
create function public.authority_document_pin(d content_drafts) returns text
language sql stable set search_path=public,pg_temp as $$
 select social_post_hash(jsonb_build_array(d.id,d.submitted_at,d.version,d.body_markdown,d.title,d.keyword_id,
   d.service_id,d.hero_asset_id,d.hero_alt,d.target_url,d.meta_title,d.meta_description,d.h1,d.cta,d.slug,d.structured_data,
   d.tldr,d.primary_keyword,d.search_intent,d.internal_links,(select content_hash from brand_assets where id=d.hero_asset_id)))
$$;
create function public.authority_document_check(d content_drafts) returns void
language plpgsql set search_path=public,pg_temp as $$
declare b uuid; a brand_assets; issue text;
begin
 select brand_workspace_id into b from content_plan_items where client_id=d.client_id and id=d.plan_item_id;
 issue:=coalesce(authority_program_issue(d.client_id,b,d.deliverable,null),
    core_keyword_eligibility(d.client_id,b,d.keyword_id,d.service_id));
 if issue is not null then raise exception '%',issue; end if;
 if cardinality(content_draft_problems(d))>0 or (d.deliverable='web_page' and nullif(d.target_url,'') is null)
    then raise exception 'Resolve content, destination or claim problems first.'; end if;
 perform authority_text_check(d.title||' '||d.body_markdown);
 if d.hero_asset_id is not null then
   select * into strict a from brand_assets where id=d.hero_asset_id and client_id=d.client_id;
   perform authority_media_check(a.content_hash,a.width,a.height,null,d.id);
 end if;
end $$;

create function public.authority_pilot(cid uuid) returns boolean
language sql stable set search_path=public,pg_temp as $$
 select exists(select from authority_rollout r join client_weekly_delivery_standards cs on cs.client_id=cid
   join delivery_standards s on s.id=cs.standard_id and s.version=3
   where r.enabled and (r.all_eligible or cid=any(r.pilot_clients)) and not cid=any(r.excluded_clients))
$$;

create function public.authority_review_extra(kind text,item uuid,expected text default null,rubric jsonb default null,note text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare d content_drafts; p social_posts; i content_plan_items; pin text; cid uuid; n int;
begin
 if not is_team() or not post_caller_is_human() then raise insufficient_privilege; end if;
 if kind='social' then
   select * into strict p from social_posts where id=item and review_status='in_review' for update;
   if exists(select from content_plan_items where social_post_id=item and authority_format is not null)
     then raise exception 'Use the calendar for a scheduled slot.'; end if;
   select * into i from content_plan_items where social_post_id=p.id and client_id=p.client_id;
   cid:=p.client_id; pin:=authority_pin(i,p);
 elsif kind='document' then
   select * into strict d from content_drafts where id=item and status='in_review' for update;
   cid:=d.client_id; pin:=authority_document_pin(d);
 else raise exception 'Choose a document or social post.'; end if;
 if not authority_pilot(cid) then raise exception 'Outside the active pilot.'; end if;
 if rubric is null then return jsonb_build_object('pin',pin); end if;
 if expected is distinct from pin then raise exception 'Content changed. Review again.'; end if;
 n:=authority_points(rubric);
 if kind='social' then
   perform authority_social_check(p,i);
   insert into authority_quality(post_id,fingerprint,score,evidence,checked_by,criteria) values(item,pin,n,note,task_actor(),rubric);
 else
   perform authority_document_check(d);
   insert into authority_document_quality(draft_id,fingerprint,score,evidence,checked_by,criteria) values(item,pin,n,note,task_actor(),rubric);
 end if;
 return jsonb_build_object('score',n);
end $$;

create function public.authority_review_gate() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare i content_plan_items; pin text; grader uuid; rating int; saved text;
begin
 if not authority_pilot(new.client_id) then return new; end if;
 if authority_approve_actor() is not true then raise exception 'Owner or designated backup approval required.'; end if;
 if tg_table_name='social_posts' then
   select * into i from content_plan_items where social_post_id=new.id and client_id=new.client_id;
   perform authority_social_check(new,i);
   pin:=authority_pin(i,new);
   select fingerprint,score,checked_by into saved,rating,grader from authority_quality
     where post_id=new.id order by checked_at desc limit 1;
 else
   perform authority_document_check(new);
   pin:=authority_document_pin(new);
   select fingerprint,score,checked_by into saved,rating,grader from authority_document_quality
     where draft_id=new.id order by checked_at desc limit 1;
 end if;
 if rating is null or rating<85 or saved is distinct from pin then raise exception 'Review the current version and score at least 85 first.'; end if;
 if grader=task_actor() then raise exception 'A different teammate must grade the final version.'; end if;
 return new;
end $$;
create trigger zzz_authority_qa before update on public.social_posts for each row
 when(new.review_status='approved' and old.review_status is distinct from 'approved') execute function public.authority_review_gate();
create trigger zzz_authority_qa before update on public.content_drafts for each row
 when(new.status='approved' and old.status is distinct from 'approved') execute function public.authority_review_gate();

do $review$
declare d text; x record;
begin
 for x in select * from (values
   ('authority_post_guard()', 'not exists(select from authority_rollout where approver=task_actor()) or not post_caller_is_human()',
      'authority_approve_actor() is not true'),
   ('authority_calendar(uuid,date)','exists(select from authority_rollout where approver=task_actor())','authority_approve_actor()'),
   ('authority_batch(uuid,text,jsonb)', $old$insert into authority_quality(post_id,fingerprint,score,evidence,checked_by)
         values(p.id,e->>'pin',(e->>'score')::int,e->>'evidence',task_actor());$old$,
    $new$perform authority_social_check(p,i);
       insert into authority_quality(post_id,fingerprint,score,evidence,checked_by,criteria)
         values(p.id,e->>'pin',authority_points(e->'criteria'),e->>'evidence',task_actor(),e->'criteria');$new$)
 ) a(sig,anchor,replacement) loop
  d:=pg_get_functiondef(('public.'||x.sig)::regprocedure);
  if cardinality(string_to_array(d,x.anchor))<>2 then raise exception 'Verify QA boundary %',x.sig; end if;
  execute replace(d,x.anchor,x.replacement);
 end loop;
end $review$;
revoke all on function public.authority_points(jsonb),public.authority_text_check(text),
 public.authority_media_check(text,integer,integer,uuid,uuid),public.authority_social_check(social_posts,content_plan_items),
 public.authority_approve_actor(),public.authority_document_pin(content_drafts),public.authority_document_check(content_drafts),
 public.authority_pilot(uuid),public.authority_review_extra(text,uuid,text,jsonb,text),public.authority_review_gate()
 from public,anon,authenticated,service_role;
grant execute on function public.authority_review_extra(text,uuid,text,jsonb,text) to authenticated;
