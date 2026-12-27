-- Non-recurring, owner-authorized additional blog deliveries. No allowances
-- are created by this migration. A release is bound to one immutable slot.
create table blog_media.supplemental_releases (
 publication_id uuid primary key references public.blog_publications(id),
 client_id uuid not null, site_id uuid not null,
 draft_id uuid not null unique references public.content_drafts(id),
 draft_version integer not null check(draft_version>0),
 release_hash text not null check(release_hash ~ '^sha256:[0-9a-f]{64}$'),
 scheduled_at timestamptz not null,
 authority text not null check(length(trim(authority))>20),
 recorded_at timestamptz not null default now(), revoked_at timestamptz,
 unique(site_id,scheduled_at)
);
alter table blog_media.supplemental_releases enable row level security;
revoke all on blog_media.supplemental_releases from public,anon,authenticated,service_role;
grant select on blog_media.supplemental_releases to service_role;

create function blog_media.has_supplement(p public.blog_publications, as_of timestamptz)
returns boolean language sql stable security invoker
set search_path to pg_catalog,pg_temp as $body$
 select exists(
   select 1 from blog_media.supplemental_releases s
   where s.publication_id=p.id and s.client_id=p.client_id
     and s.site_id::text=p.snapshot->'destination'->>'site_id'
     and s.draft_id=p.draft_id and s.draft_version=p.draft_version
     and s.release_hash=p.release_hash and s.scheduled_at=p.scheduled_at
     and p.status='queued' and s.revoked_at is null
     and s.scheduled_at<=as_of
     and date_trunc('month',s.scheduled_at at time zone 'America/Chicago')
         =date_trunc('month',as_of at time zone 'America/Chicago')
 );
$body$;
revoke all on function blog_media.has_supplement(public.blog_publications,timestamptz) from public,anon,authenticated,service_role;
grant execute on function blog_media.has_supplement(public.blog_publications,timestamptz) to service_role;

-- Preserve the service-only entry point, eligibility checks, repository and
-- client locks, and all lease handling. Evaluate only after the ordinary cap.
do $migration$
declare
 src text := pg_get_functiondef('public.blog_publication_claim(uuid)'::regprocedure);
 original text := 'if not blog_publication_has_room(p.client_id, d.service_id) then';
begin
 if array_length(string_to_array(src,original),1) is distinct from 2 then
   raise exception 'Unexpected publisher quota check. Review the current definition.';
 end if;
 execute replace(src,original,
   'if not blog_publication_has_room(p.client_id, d.service_id)
      and not blog_media.has_supplement(p,now()) then');
end $migration$;
