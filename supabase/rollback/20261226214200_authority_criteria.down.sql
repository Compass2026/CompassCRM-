-- Rehearsal rollback for an unused release. Run transactionally, newest first.
-- Stop on a later patch or operational data. No cascade, no history rewrite.
set local lock_timeout='3s';
set local search_path=public,pg_temp;
do $verify$
declare r record;
begin
 for r in select * from (values
  ('authority_approve_actor()','e0bdd10a76845cd76d4137d2c6b48e2c'),
  ('authority_batch(uuid,text,jsonb)','95ad8a0f813b89a4dfdc46d3767ecf83'),
  ('authority_calendar(uuid,date)','9ec2804ef3fd5646431c7d7e0d83f23a'),
  ('authority_document_check(content_drafts)','9ca78c9ac5e2f8708774a94317a1475a'),
  ('authority_document_pin(content_drafts)','a992c27df467c3c7cb09384f8baf7ccd'),
  ('authority_media_check(text,integer,integer,uuid,uuid)','5c12b693a63237a53d4cd1fce5399f15'),
  ('authority_pilot(uuid)','f82f05ad7827bc3b666baa383ec6fb3e'),
  ('authority_points(jsonb)','f53d9a844cf366f93cf85035cb3d040e'),
  ('authority_post_guard()','4c89395c4185f394eac87e61cb447b90'),
  ('authority_review_extra(text,uuid,text,jsonb,text)','d722027e6f8baede468839c8b57bdcef'),
  ('authority_review_gate()','bc54928a74eb640f813a630eed73bb73'),
  ('authority_social_check(social_posts,content_plan_items)','a36ac6efafa47886bacd49fc6620c95b'),
  ('authority_text_check(text)','e89fa19cd0f4b6813bd29ba5ff0ee88e')) x(sig,expected) loop
   if md5(pg_get_functiondef(r.sig::regprocedure)) is distinct from r.expected then
     raise exception 'Function drift in %. Reconcile before rollback.',r.sig;
   end if;
 end loop;
end $verify$;
do $guard$ begin if exists(select from authority_document_quality) or exists(select from authority_quality) or exists(select from authority_rollout where enabled or backup_approver is not null) then raise exception 'In use. Preserve records and reconcile manually.'; end if; end $guard$;
drop trigger zzz_authority_qa on content_drafts;
drop trigger zzz_authority_qa on social_posts;
CREATE OR REPLACE FUNCTION public.authority_batch(p_client uuid, p_action text, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare e jsonb; i content_plan_items; p social_posts; problem text; n integer:=0; digest text; checked uuid;
begin
 if not is_team() or not post_caller_is_human() then raise exception 'Team only' using errcode='42501'; end if;
 if p_action is null or p_action not in ('grade','attach','approve','schedule','reject') or
   jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100
   or (select count(distinct j->>'id') from jsonb_array_elements(p_items) j)<>jsonb_array_length(p_items)
 then raise exception 'Choose 1 to 100 distinct slots and one action.'; end if;
 for e in select value from jsonb_array_elements(p_items) order by value->>'id' loop
   select * into strict i from content_plan_items where id=(e->>'id')::uuid and client_id=p_client
      and authority_format is not null and retired_at is null for update;
   select * into strict p from social_posts where id=i.social_post_id and client_id=p_client for update;
   perform 1 from social_accounts where id=p.social_account_id for update;
   select id into checked from authority_quality where post_id=p.id order by checked_at desc limit 1;
   if p.publish_status<>'not_scheduled' or authority_pin(i,p) is distinct from e->>'pin'
     or checked is distinct from (e->>'check_id')::uuid then raise exception 'Calendar changed. Reload before deciding.'; end if;
   if p_action='attach' then
     digest:=e->>'hash';
     if i.authority_format<>'reel' or p.review_status not in ('draft','in_review','rejected') or
       digest is null or digest !~ '^[0-9a-f]{64}$' or exists(select from post_assets where post_id=p.id) or
       not exists(select from storage.objects where bucket_id='authority-reels' and name=p.client_id||'/'||p.id||'/'||digest||'.mp4')
       then raise exception 'Use a stored MP4 and remove existing stills first.'; end if;
     if p.review_status<>'draft' then update social_posts set review_status='draft' where id=p.id; end if;
     update social_posts set authority_reel_hash=digest,no_image_reason=null where id=p.id;
     update social_posts set review_status='in_review' where id=p.id;
   elsif p_action='reject' then
     if p.review_status<>'in_review' or nullif(btrim(e->>'feedback'),'') is null or
       coalesce(e->>'category','') not in ('copy','creative','both') then raise exception 'Choose what to revise and give feedback.'; end if;
     update social_posts set review_status='rejected',review_note=e->>'feedback',rejection_category=e->>'category' where id=p.id;
   else
     problem:=authority_problem(i,p);
     if problem is not null then raise exception '%',problem; end if;
     if p_action='grade' then
       if p.review_status<>'in_review' then raise exception 'Grade a submitted draft.'; end if;
       insert into authority_quality(post_id,fingerprint,score,evidence,checked_by)
         values(p.id,e->>'pin',(e->>'score')::int,e->>'evidence',task_actor());
     elsif p_action='approve' then
       if p.review_status<>'in_review' then raise exception 'Already approved.'; end if;
       update social_posts set review_status='approved' where id=p.id;
     elsif p.review_status='approved' then
       update social_posts set publish_status='scheduled',scheduled_at=(i.planned_date+time '10:00') at time zone 'America/Chicago' where id=p.id;
     else
       perform social_post_approve_and_schedule(p.id,p.submitted_at,(i.planned_date+time '10:00') at time zone 'America/Chicago','V3 calendar');
     end if;
   end if;
   n:=n+1;
 end loop;
 return n;
end $function$;
CREATE OR REPLACE FUNCTION public.authority_calendar(p_client uuid, p_from date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare result jsonb;
begin
 if not is_team() or not post_caller_is_human() then raise exception 'Team only' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',i.id,'day',i.planned_date,'format',i.authority_format,'brand',w.name,'topic',i.topic,
   'post',p.id,'caption',p.copy,'keyword',k.keyword,'intent',p.search_intent,'service',s.name,
   'cta',p.cta_type,'url',p.cta_url,'target',i.target_url,'account',content_social_destination(p),
   'review',p.review_status,'delivery',p.publish_status,'feedback',p.review_note,
   'live',p.published_url,'external',p.external_post_id,'error',p.error,
   'scheduled',p.scheduled_at,'media',case when p.id is not null then social_post_snapshot(p) end,
   'issue',case when p.publish_status in ('published','scheduled','publishing','failed') then p.error
                when p.id is null then coalesce(i.hold_reason,r.reason,'Needs a linked draft.') else authority_problem(i,p) end,
   'pin',x.pin,'grade',case when q.fingerprint=x.pin then q.score end,'evidence',case when q.fingerprint=x.pin then q.evidence end,
   'check_id',q.id,'publish_at',(i.planned_date+time '10:00') at time zone 'America/Chicago'
 ) order by i.planned_date,w.name,i.channel),'[]'::jsonb) into result
 from content_plan_items i left join client_brand_workspaces w on w.id=i.brand_workspace_id
 left join social_posts p on p.id=i.social_post_id and p.client_id=i.client_id
 left join services s on s.id=p.service_id left join keywords k on k.id=p.keyword_id
 left join social_slot_readiness(p_client,p_from,p_from+62) r on r.plan_item_id=i.id
 left join lateral (select case when p.id is not null then authority_pin(i,p) end pin) x on true
 left join lateral (select * from authority_quality where post_id=p.id order by checked_at desc limit 1) q on true
 where i.client_id=p_client and i.authority_format is not null and i.retired_at is null and i.planned_date between p_from and p_from+62;
 return jsonb_build_object('rows',result,'eligible',authority_eligible(p_client),
   'owner',exists(select from authority_rollout where approver=task_actor()),
   'enabled',(select enabled from authority_rollout),'start',(select starts from authority_rollout));
end $function$;
CREATE OR REPLACE FUNCTION public.authority_post_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare i content_plan_items; issue text; q authority_quality; target_time timestamptz;
begin
 if tg_op='INSERT' then
   if new.authority_reel_hash is not null then raise exception 'Attach the Reel to a planned draft.'; end if;
   return new;
 end if;
 if new.authority_reel_hash is not distinct from old.authority_reel_hash
    and new.review_status=old.review_status and new.publish_status=old.publish_status
    and new.scheduled_at is not distinct from old.scheduled_at and new.keyword_id is not distinct from old.keyword_id then return new; end if;
 select * into i from content_plan_items where social_post_id=new.id and authority_format is not null;
 if new.authority_reel_hash is distinct from old.authority_reel_hash and
   (i.authority_format is distinct from 'reel' or new.platform<>'facebook' or old.review_status<>'draft'
    or new.review_status<>'draft' or not post_caller_is_human() or not is_team()) then
    raise exception 'Only a team member can attach video to a planned Facebook Reel draft.';
 end if;
 if new.authority_reel_hash is not null and (i.authority_format is distinct from 'reel' or new.platform<>'facebook')
   then raise exception 'Invalid Reel destination.'; end if;
 if i.id is null then return new; end if;
 if new.publish_status='publishing' and old.publish_status='scheduled'
   and (old.scheduled_at>clock_timestamp() or (clock_timestamp() at time zone 'America/Chicago')::date<>i.planned_date)
   then raise exception 'Outside the approved delivery window. Review the date before publishing.'; end if;
 if new.keyword_id is distinct from old.keyword_id and new.review_status<>'draft' then raise exception 'Withdraw before changing a keyword.'; end if;
 target_time:=(i.planned_date+time '10:00') at time zone 'America/Chicago';
 if (new.review_status='approved' and old.review_status<>'approved')
   or (new.publish_status='scheduled' and old.publish_status in ('not_scheduled','failed')) then
   if old.publish_status='failed' and post_caller_kind()='publisher' then
     if old.review_status<>'approved' or new.review_status<>'approved'
        or old.approved_hash is null or old.approved_hash is distinct from new.approved_hash
        or new.approved_hash is distinct from social_post_hash(social_post_snapshot(new))
        or new.scheduled_at is distinct from old.scheduled_at
        or new.approved_publish_at is distinct from old.approved_publish_at
        or new.approved_destination is distinct from old.approved_destination
        or new.publish_key is distinct from old.publish_key then
       raise exception 'Retry requires the same approval, content, destination and schedule.';
     end if;
   elsif not exists(select from authority_rollout where approver=task_actor()) or not post_caller_is_human() then
     raise exception 'The configured Compass owner must approve this calendar.' using errcode='42501'; end if;
   issue:=authority_problem(i,new);
   if issue is not null then raise exception '%',issue; end if;
   select * into q from authority_quality where post_id=new.id order by checked_at desc limit 1;
   if q.score is null or q.score<85 or q.fingerprint is distinct from authority_pin(i,new)
     then raise exception 'Review the current creative, destination and copy and score at least 85 first.'; end if;
   perform pg_advisory_xact_lock(hashtextextended('authority-day:'||new.social_account_id||':'||i.planned_date,0));
   if exists(select from social_posts s where s.id<>new.id and s.social_account_id=new.social_account_id
     and s.publish_status in ('scheduled','publishing','published')
     and (coalesce(s.published_at,s.scheduled_at) at time zone 'America/Chicago')::date=i.planned_date)
     then raise exception 'This destination already has a post on that date.'; end if;
 end if;
 if new.publish_status='scheduled' and new.scheduled_at is distinct from target_time
    and (old.publish_status<>'scheduled' or old.scheduled_at is distinct from new.scheduled_at)
    and post_caller_kind()<>'publisher' then raise exception 'Use the slot date at 10 AM Central.'; end if;
 if new.publish_status='publishing' and old.publish_status='scheduled' and
   (public.authority_program_issue(new.client_id,i.brand_workspace_id,i.channel::text,new.social_account_id,true) is not null or i.hold is not null or i.retired_at is not null or i.not_delivered_at is not null)
 then raise exception 'Authority delivery is held.'; end if;
 return new;
end $function$;
drop function public.authority_approve_actor();
drop function public.authority_document_check(content_drafts);
drop function public.authority_document_pin(content_drafts);
drop function public.authority_media_check(text,integer,integer,uuid,uuid);
drop function public.authority_pilot(uuid);
drop function public.authority_points(jsonb);
drop function public.authority_review_extra(text,uuid,text,jsonb,text);
drop function public.authority_review_gate();
drop function public.authority_social_check(social_posts,content_plan_items);
drop function public.authority_text_check(text);
drop table authority_document_quality;
alter table authority_rollout drop column backup_approver;
alter table authority_quality drop column criteria;
