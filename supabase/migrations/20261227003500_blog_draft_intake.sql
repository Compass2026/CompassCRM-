-- Prepared copy enters the editor through a signed-in admin. No generation,
-- planner changes, task claims, approval, delivery or publishing.
create schema blog_intake;
revoke all on schema blog_intake from public,anon,authenticated,service_role;
create table blog_intake.items(
  batch text not null check(batch ~ '^[A-Z0-9-]{6,50}$'),
  ref text not null check(ref ~ '^B[0-9]{3,5}$'),
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  draft_id uuid unique,
  recorded_at timestamptz not null default now(),
  imported_at timestamptz,
  actor uuid,
  primary key(batch,ref),
  check((draft_id is null)=(imported_at is null))
);
alter table blog_intake.items enable row level security;
revoke all on blog_intake.items from public,anon,authenticated,service_role;

-- Only a prepared item can be opened. Identity, content, editorial holds and
-- image references are never supplied by the browser. Idempotent per item.
create function public.blog_draft_intake(p_batch text,p_open boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare
  i blog_intake.items; j jsonb; k public.keywords; w public.client_brand_workspaces;
  d public.content_drafts; a public.brand_assets; v_service uuid; v_problem text;
  result jsonb:='[]'; reason text; hero_note text; doc jsonb; tag text;
  previous text:=coalesce(current_setting('compass.content_draft_system',true),'');
begin
  if not (post_caller_is_human() is true and is_team_admin() is true) then
    raise exception 'Signed-in admin required' using errcode='42501';
  end if;
  if p_open and not pg_try_advisory_xact_lock(hashtextextended('blog-intake',0)) then
    raise exception 'Another blog import is in progress';
  end if;
  for i in select * from blog_intake.items where batch=p_batch order by ref loop
    j:=i.payload; reason:=null; hero_note:=null;
    if i.draft_id is null then
      begin
        if not exists(select 1 from clients c join sites s on s.client_id=c.id
            join client_authority_packages ap on ap.client_id=c.id
            where c.id=i.client_id and s.id=i.site_id and c.status in ('active','launching')
              and s.url=j->>'site' and ap.paused_at is null and ap.blogs>0 and authority_service_in_scope(c.id)) then
          raise exception 'Inactive site or service package';
        end if;
        if nullif(j->>'keyword_id','') is null then raise exception 'Proposed keyword needs a governed mapping'; end if;
        select * into strict k from keywords where id=(j->>'keyword_id')::uuid and client_id=i.client_id
          and is_active and keyword=j->>'kw' and intent::text=j->>'intent' for share;
        select id into strict v_service from services where id=k.service_id and client_id=i.client_id
          and status='approved' and page_url=j->>'service' for share;
        select * into w from client_brand_workspaces where client_id=i.client_id and blog_site_id=i.site_id
          and v_service=any(service_ids) and status='approved';
        if (content_site_destination(i.client_id,v_service)->>'site_id')::uuid is distinct from i.site_id
           or (w.id is null and exists(select from client_brand_workspaces where client_id=i.client_id)) then
          raise exception 'Brand or site mismatch';
        end if;
        v_problem:=core_keyword_eligibility(i.client_id,w.id,k.id,v_service,'blog');
        if v_problem is not null then raise exception '%',v_problem; end if;
        if core_copy_hold(i.client_id,w.id,j::text,v_service,j->>'service') is not null then
          raise exception 'Promotion hold';
        end if;
        if nullif(trim(j->>'title'),'') is null or nullif(trim(j->>'tldr'),'') is null or
            nullif(j->>'slug','') is null or coalesce(length(j->>'body'),0)<1500
            or j->'cta'->>'url' is distinct from j->>'service'
            or not coalesce((j->'inlinks') ? (j->>'service'),false) then raise exception 'Incomplete draft'; end if;
        if exists(select from content_drafts x where x.client_id=i.client_id and
            (x.slug=j->>'slug' or lower(x.title)=lower(j->>'title') or lower(x.topic)=lower(j->>'title')))
           or exists(select from content_posts cp where cp.client_id=i.client_id and
              (lower(cp.title)=lower(j->>'title') or rtrim(cp.url,'/') like '%/'||(j->>'slug')))
           or exists(select from content_plan_items pi where pi.client_id=i.client_id
              and pi.deliverable='blog' and lower(pi.topic)=lower(j->>'title')) then
          raise exception 'Existing content or plan conflict';
        end if;
        if p_open then
          tag:=i.batch||' '||i.ref;
          doc:=jsonb_build_object('kind','blog','intake',tag,'tldr',jsonb_build_object('required',true),
            'gate',jsonb_build_object('brand_workspace_id',w.id,'brand_workspace_version',w.version));
          -- Same team request boundary as Generate, without a task or worker.
          perform set_config('compass.content_draft_system','on',true);
          insert into content_drafts(client_id,deliverable,status,topic,primary_keyword,keyword_id,search_intent,
            service_id,target_url,request_note,requested_by,brief,runtime,title,body_markdown)
          values(i.client_id,'blog','draft',j->>'title',k.keyword,k.id,k.intent,v_service,j->>'service',
            tag||' · Imported copy. Check claims, image and sources before review.',task_actor(),doc,'Compass blog intake',j->>'title',j->>'body')
          returning * into d;
          perform set_config('compass.content_draft_system',previous,true);
          -- Normal team edit increments version, measures the body and clears lint.
          update content_drafts set title=j->>'title',slug=j->>'slug',h1=j->>'title',tldr=j->>'tldr',
            meta_title=j->>'meta_title',meta_description=j->>'meta_description',body_markdown=j->>'body',
            internal_links=j->'links',outline=j->'outline',cta=j->'cta'
            where id=d.id and status='draft' and version=0 returning * into strict d;
          if d.status<>'draft' or d.version<>1 or d.final_content_post_id is not null or d.plan_item_id is not null
            or d.approved_hash is not null or d.word_count not between 700 and 2000
            or cardinality(brand_content_problems(i.client_id,v_service,d.brief))>0 then raise exception 'Draft check failed'; end if;
          if j->>'asset' is not null then
            select * into a from brand_assets where id=(j->>'asset')::uuid and client_id=i.client_id
               and content_hash=j->>'sha256' for update;
            if a.id is not null and cardinality(content_draft_hero_problems(i.client_id,v_service,a.id,j->>'alt_text'))=0
                and not exists(select from content_drafts cd join brand_assets b on cd.hero_asset_id=b.id
                               where b.content_hash=a.content_hash) then
              update content_drafts set hero_asset_id=a.id,hero_alt=j->>'alt_text'
                where id=d.id and status='draft' returning * into strict d;
            end if;
          end if;
          update blog_intake.items set draft_id=d.id,actor=task_actor(),imported_at=now()
            where batch=i.batch and ref=i.ref and draft_id is null returning * into strict i;
        end if;
      exception when no_data_found then reason:='Keyword or service needs review';
        when others then reason:=left(sqlerrm,220);
      end;
    end if;
    if i.draft_id is not null then
      select * into d from content_drafts where id=i.draft_id and client_id=i.client_id;
      if d.id is null then reason:='Original draft unavailable. Do not duplicate.';
      elsif d.hero_asset_id is null then hero_note:='Image pending'; end if;
    end if;
    result:=result||jsonb_build_array(jsonb_build_object('ref',i.ref,'client',i.client_id,'title',j->>'title',
      'draft',i.draft_id,'problem',reason,'image',hero_note,'site',j->>'site',
      'held_copy',case when i.draft_id is null and not p_open then j->>'body' end));
  end loop;
  return result;
end $fn$;
revoke all on function public.blog_draft_intake(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.blog_draft_intake(text,boolean) to authenticated;
