-- Fictional acs.X and acs.Y, created by the database test's fixture loader.
begin;
select set_config('request.jwt.claim.sub','acc00000-0000-4000-a000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
-- Proposals from the normal service path; human approval is tested as actual
-- authenticator session authorization, never by replacing identity functions.
select acs.list('X',1,'proposed',acs.kws('X',1,50));
select acs.ok('G1 nonhuman cannot approve',acs.err(format('update core_keyword_lists set status=''approved'' where id=%L',acs.id('X:l1')))='42501');
set session authorization authenticator;
set local role authenticated;
update core_keyword_lists set status='approved' where id=acs.id('X:l1');
reset role;
reset session authorization;
select acs.ok('G2 original 50 tracked',(select count(*)=50 from keywords where client_id=acs.id('X') and is_tracked));
-- Legacy replacement keeps original behavior.
select acs.list('X',2,'proposed',acs.kws('X',2,51));
set session authorization authenticator;
set local role authenticated;
update core_keyword_lists set status='approved' where id=acs.id('X:l2');
reset role;
reset session authorization;
select acs.ok('G3 legacy 50→50 still allowed incl tracking',(select status='approved' from core_keyword_lists where id=acs.id('X:l2')) and
 (select not is_tracked from keywords where id=acs.id('X:k1')) and (select is_tracked from keywords where id=acs.id('X:k51')));
-- Construct actual post/owner evidence before growth; this checks migration
-- changes list scope only, not immutable existing media/captions/CTA/hash.
insert into social_accounts (id,client_id,platform,display_name,external_account_id) values(acs.id('fbX'),acs.id('X'),'facebook','Fixture','9001');
alter table social_posts disable trigger user;
alter table social_posts enable trigger social_posts_aa_core_keyword;
alter table social_posts enable trigger social_posts_core_keyword_record;
alter table social_posts enable trigger social_posts_ab_promotion_hold;
insert into social_posts (id,client_id,platform,search_intent,service_id,keyword_id,review_status,publish_status,created_at,social_account_id,copy,cta_type,cta_url)
values (acs.id('old'),acs.id('X'),'facebook','commercial',acs.id('X:s3'),acs.id('X:k2'),'draft','not_scheduled',now(),acs.id('fbX'),'Fixture copy.','LEARN_MORE',acs.host('X')||'/services/zqx-3');
update social_posts set review_status='in_review' where id=acs.id('old');
alter table social_posts disable trigger user;
update social_posts p set review_status='approved', reviewed_by=acs.id('team'), reviewed_at=now(), approved_snapshot=social_post_snapshot(p), approved_hash=social_post_hash(social_post_snapshot(p)) where p.id=acs.id('old');
alter table social_posts enable trigger social_posts_aa_core_keyword;
alter table social_posts enable trigger social_posts_core_keyword_record;
alter table social_posts enable trigger social_posts_ab_promotion_hold;
create temp table growth_old as select p.approved_hash, social_post_snapshot(p) snap, (select jsonb_agg(to_jsonb(l) order by l.id) from core_keyword_links l where l.social_post_id=p.id) links from social_posts p where id=acs.id('old');
select acs.ok('G4 existing approval and link fixture populated',(select approved_hash is not null and links is not null from growth_old));
-- New owner and term: genuine separately verified subpage, distinct from generic service page.
update keywords set target_url=acs.host('X')||'/services/zqx-3/branded' where id=acs.id('X:k52');
set local session_replication_role=replica;
insert into page_groups(client_id,name,page_type,target_url,primary_keyword_id,status,supporting_keyword_ids)
values(acs.id('X'),'Branded service','service',acs.host('X')||'/services/zqx-3/branded',acs.id('X:k52'),'approved','{}');
insert into owner_page_checks(client_id,requested_url,url_norm,final_url,http_status,verdict,method,source_ref)
values(acs.id('X'),acs.host('X')||'/services/zqx-3/branded',acs.host('X')||'/services/zqx-3/branded',acs.host('X')||'/services/zqx-3/branded',200,'live','http','synthetic');
set local session_replication_role=origin;
select acs.list('X',3,'proposed',acs.kws('X',2,53));
select acs.list('X',4,'proposed',acs.kws('X',3,54));
select acs.list('X',5,'proposed',acs.kws('X',2,51)||acs.id('X:k54'));
update keywords set keyword='ZQX PLUMBO-3' where id=acs.id('X:k54');
select acs.list('X',6,'proposed',acs.kws('X',2,51)||acs.id('X:k55'));
update keywords set core_parent_keyword_id=acs.id('X:k2') where id=acs.id('X:k55');
select acs.ok('G5 cross-client growth denied',acs.err(format('insert into core_keyword_lists(client_id,version,keyword_ids,source_ref) values (%L,1,%L,''fixture'')',acs.id('X'),acs.kws('X',2,51)||acs.id('Y:k1')))='23514');
select acs.ok('G6 cap 101 denied',acs.err(format('insert into core_keyword_lists(client_id,version,keyword_ids,source_ref) values (%L,1,%L,''fixture'')',acs.id('X'),acs.kws('X',1,101)))='23514');
select acs.list('X',7,'proposed',acs.kws('X',2,50));
-- Explicit independent tracking for the second growth term, never changed by approval.
update keywords set is_tracked=true where id=acs.id('X:k53');
set session authorization authenticator;
set local role authenticated;
select acs.ok('G7 changed prefix refused',acs.err(format('update core_keyword_lists set status=''approved'' where id=%L',acs.id('X:l4')))='23514');
select acs.ok('G8 normalized duplicate refused',acs.err(format('update core_keyword_lists set status=''approved'' where id=%L',acs.id('X:l5')))='23514');
select acs.ok('G9 child suffix refused',acs.err(format('update core_keyword_lists set status=''approved'' where id=%L',acs.id('X:l6')))='23514');
select acs.ok('G10 under 50 refused',acs.err(format('update core_keyword_lists set status=''approved'' where id=%L',acs.id('X:l7')))='23514');
update core_keyword_lists set status='approved' where id=acs.id('X:l3');
reset role;
reset session authorization;
select acs.ok('G11 baseline prefix retained and v2 history unchanged',(select keyword_ids=acs.kws('X',2,53) and status='approved' from core_keyword_lists where id=acs.id('X:l3')) and
 (select keyword_ids=acs.kws('X',2,51) and status='superseded' and approved_at is not null from core_keyword_lists where id=acs.id('X:l2')));
select acs.ok('G12 no new paid tracking; explicit true retained',(select not is_tracked from keywords where id=acs.id('X:k52')) and (select is_tracked from keywords where id=acs.id('X:k53')));
select normalize_tracked_keywords(acs.id('X'));
select acs.ok('G13 normalization does not enroll growth',(select not is_tracked from keywords where id=acs.id('X:k52')) and (select is_tracked from keywords where id=acs.id('X:k53')));
select acs.ok('G14 existing hash/snapshot and all historical links unchanged',(select p.approved_hash=o.approved_hash and social_post_snapshot(p)=o.snap and
 (select jsonb_agg(to_jsonb(l) order by l.id) from core_keyword_links l where l.social_post_id=p.id)=o.links from social_posts p cross join growth_old o where p.id=acs.id('old')));
select acs.ok('G15 growth ready for exact owner only',core_keyword_eligibility(acs.id('X'),null,acs.id('X:k52'),acs.id('X:s3'),'post') is null);
insert into social_posts (id,client_id,platform,search_intent,service_id,keyword_id,review_status,publish_status,created_at,social_account_id,copy,cta_type,cta_url)
values (acs.id('new'),acs.id('X'),'facebook','commercial',acs.id('X:s3'),acs.id('X:k52'),'draft','not_scheduled',now(),acs.id('fbX'),'New growth copy.','LEARN_MORE',acs.host('X')||'/services/zqx-3/branded');
update social_posts set review_status='in_review' where id=acs.id('new');
select acs.ok('G16 new exact-owner post gate records v3',(select list_version=3 from core_keyword_links where social_post_id=acs.id('new')));
insert into social_posts (id,client_id,platform,search_intent,service_id,keyword_id,review_status,publish_status,created_at,social_account_id,copy,cta_type,cta_url)
values (acs.id('bad'),acs.id('X'),'facebook','commercial',acs.id('X:s3'),acs.id('X:k52'),'draft','not_scheduled',now(),acs.id('fbX'),'Wrong CTA copy.','LEARN_MORE',acs.host('X')||'/services/zqx-3');
select acs.ok('G17 wrong CTA still fails',acs.err(format('update social_posts set review_status=''in_review'' where id=%L',acs.id('bad')))='23514');
set session authorization authenticator;
set local role authenticated;
select acs.ok('G18 approved scope contains 52',(select jsonb_array_length((authority_core_scope(acs.id('X'))->'programs'->0->'list'->'keyword_ids'))=52));
select acs.ok('G19 site readiness no list-size block',not exists(select 1 from jsonb_array_elements(site_program_readiness(acs.id('X'))->'programs') p where p::text like '%"code": "list_size"%'));
reset role;
reset session authorization;
select acs.list('X',8,'proposed',acs.kws('X',2,53)||acs.id('X:k56')||acs.id('X:k57'));
select acs.list('X',9,'proposed',acs.kws('X',2,51));
set session authorization authenticator;
set local role authenticated;
update core_keyword_lists set status='approved' where id=acs.id('X:l8');
select acs.ok('G20 next append retains 52 and adds 2',(select cardinality(keyword_ids)=54 and status='approved' from core_keyword_lists where id=acs.id('X:l8')));
select acs.ok('G21 stale lower version cannot approve',acs.err(format('update core_keyword_lists set status=''approved'' where id=%L',acs.id('X:l4')))='23514');
select acs.ok('G22 cannot shrink after expansion',acs.err(format('update core_keyword_lists set status=''approved'' where id=%L',acs.id('X:l9')))='23514');
reset role;
reset session authorization;
rollback;
