import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { marketingFeed, estimatedReturn, priorEnd, trafficSeries } from "../src/lib/connect-marketing.ts";

test("Marketing treats missing values separately from zero and validates public post URLs",()=>{
  const now=Date.parse("2026-11-30T12:00:00Z");
  const range={start:"2026-11-01",end:"2026-11-29"};
  const good={state:"published",at:"2026-11-01T12:00:00Z",url:"https://www.facebook.com/123_45"};
  const next={state:"scheduled",at:"2027-01-01T12:00:00Z",url:"private",copy:"unapproved"};
  const input={
    sites:[{host:"good.test",traffic:{...range,sessions:0,views:3},search:{...range,clicks:1},ranks:[{kind:"organic",at:good.at,placed:4,tracked:50}]},{host:"javascript:alert(1)"}],
    channels:[{platform:"facebook",state:"enabled",posts:[good,good,next,{...good,url:"https://facebook.com.attacker.test/a"}, {...good,url:"https://facebook.com/2_3?secret=1"}]},
      {platform:"google_business",state:"off",posts:[good,next]}]
  };
  const data=marketingFeed(input,now);
  assert.equal(data.sites.length,1);assert.equal(data.sites[0].traffic.sessions,0);
  assert.equal(data.sites[0].search,null);
  assert.equal("ranks" in data.sites[0],false,"Discard legacy ranking data before rendering Connect");
  assert.deepEqual(data.channels[0].posts,[good,{state:"scheduled",at:next.at,url:null}]);
  assert.deepEqual(data.channels[1].posts,[]);
  assert.equal(marketingFeed(null,now),null);
});
test("Pilot membership, website ownership, approved post evidence and revocation",async()=>{
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table clients(id uuid primary key);
      create table portal_users(id uuid primary key,client_id uuid,auth_user_id uuid,is_active boolean,access_scope text);
      create table crm_lite_settings(client_id uuid,enabled boolean,portal_enabled boolean,workspace_enabled boolean);
      create table inquiry_sources(client_id uuid,enabled boolean,site_url text);
      create table content_posts(id uuid default gen_random_uuid(),client_id uuid, title text, url text, origin text default 'compass', status text default 'published',published_at date default '2025-02-01');
      create function auth.uid() returns uuid language sql as $$select current_setting('sandbox.actor')::uuid$$;
      grant usage on schema auth to authenticated;
      create function portal_client_id() returns uuid language sql security definer as $$select client_id from portal_users where auth_user_id=auth.uid() and is_active limit 1$$;
      create view portal_crm_lite as select client_id,portal_enabled,workspace_enabled from crm_lite_settings where client_id=portal_client_id() and enabled and portal_enabled;
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261228011500_compass_connect_pilot.sql",import.meta.url),"utf8"));
    const a=crypto.randomUUID(), b=crypto.randomUUID(), ua=crypto.randomUUID(), ub=crypto.randomUUID();
    await db.exec(`
      insert into clients values ('${a}'), ('${b}');
      insert into portal_users values ('${ua}','${a}','${ua}',true,'leads_only'), ('${ub}','${b}','${ub}',true,'leads_only');
      insert into crm_lite_settings select id,true,true,true from clients;
      insert into inquiry_sources select id,true,'https://site.test' from clients;
      insert into content_posts(client_id,title,url) values
        ('${a}','Visible','https://www.site.test/a'),('${a}','External','https://elsewhere.test/a'),
        ('${b}','Wrong tenant','https://site.test/b');
      insert into content_posts(client_id,title,url,status) values ('${a}','Unpublished','https://site.test/d','approved');
      insert into content_posts(client_id,title,url,published_at) values ('${a}','Scheduled','https://site.test/f','2999-01-01');
      set sandbox.actor='${ua}'; set role authenticated;
    `);
    await db.exec(`reset role;
      create table sites(client_id uuid,url text,last_pushed_at timestamptz);
      create table ga4_performance_imports(client_id uuid,period date,period_end date,data jsonb,created_at timestamptz);
      create table gsc_performance_imports(client_id uuid,property text,period date,period_end date,data jsonb,created_at timestamptz);
      create table rank_snapshots(keyword_id uuid,run_id uuid,result_type text,recorded_at timestamptz,position int,site_host text);
      create table keywords(id uuid,client_id uuid);
      create table rank_runs(id uuid,client_id uuid,status text);
      create table social_accounts(id uuid,client_id uuid,platform text,publish_page_id text,publish_verified_at timestamptz,publish_health jsonb,publish_enabled boolean,access_token text);
      create table social_posts(client_id uuid,social_account_id uuid,platform text,review_status text,publish_status text,approved_hash text,approved_destination text,external_post_id text,published_url text,published_at timestamptz,scheduled_at timestamptz,copy text);
      insert into ga4_performance_imports values
        ('${a}','2025-11-01','2025-11-02','{"host":"site.test","values":{"website_sessions":0,"website_pageviews":4}}',now()),
        ('${b}','2025-11-01','2025-11-03','{"host":"site.test","values":{"website_sessions":666}}',now());
      insert into gsc_performance_imports values
        ('${a}','sc-domain:site.test','2025-11-01','2025-11-30','{"aggregation":"byProperty","search_type":"web","values":{"search_clicks":8,"search_impressions":234}}',now());
      insert into rank_runs values ('${ua}','${a}','complete');
      insert into keywords values ('${a}','${a}'), ('${b}','${b}');
      insert into rank_snapshots values ('${a}','${ua}','organic',now(),7,'site.test'),('${b}','${ua}','organic',now(),3,'site.test');
      insert into social_accounts values ('${ua}','${a}','facebook','123',now(),'{"status":"healthy"}',true,'private');
      insert into social_posts select '${a}','${ua}','facebook',review,state,'hash','facebook:123','123_456',url,now()-interval '2 days',now()+interval '2 days','private'
        from (values ('approved','published','https://www.facebook.com/123_456'),('in_review','published','https://www.facebook.com/123_999'),
          ('approved','published','https://site.test/credentials'),('approved','scheduled',null),('draft','scheduled',null)) p(review,state,url);
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261228024000_connect_marketing.sql",import.meta.url),"utf8"));
    const read=async()=> (await db.query("select connect_marketing m from portal_crm_lite")).rows[0]?.m;
    await db.exec("set role authenticated");
    assert.equal(await read(),null);
    await db.exec(`reset role;insert into connect_pilot_access values ('${ua}','${a}');set role authenticated`);
    const m=await read();
    assert.equal(m.sites.length,1);
    assert.equal(m.sites[0].traffic.sessions,0);
    assert.equal(m.sites[0].search.clicks,8);
    assert.equal(m.sites[0].ranks[0].placed,1);
    assert.equal(m.channels[0].posts.length,2);
    assert.equal(m.channels[0].posts[0].url,null);
    assert.equal(m.channels[1].state,"missing");
    assert.doesNotMatch(JSON.stringify(m),/private|credentials|_999|access_token/);
    await assert.rejects(db.query("select * from connect_private.approved_channels"),/permission denied/);
    await assert.rejects(db.query("select * from social_accounts"),/permission denied/);
    await db.exec("reset role;update social_accounts set publish_enabled=false;update inquiry_sources set enabled=false;set role authenticated");
    assert.equal((await read()).channels[0].state,"off");
    assert.equal((await read()).channels[0].posts.length,1);
    assert.equal((await read()).sites.length,0);
    await db.exec(`set sandbox.actor='${ub}'`);assert.equal(await read(),null);
    await db.exec(`reset role;delete from connect_pilot_access;set sandbox.actor='${ua}';set role authenticated`);assert.equal(await read(),null);
  } finally { await db.close(); }
});

test("Marketing counts each site once per shared date and only renders safe headers", async()=>{
  const {connectArticles}=await import("../src/lib/compass-connect.ts");
  const point={start:"2026-11-01",end:"2026-11-02",sessions:4,views:8,secret:"private"};
  const model=marketingFeed({sites:[
    {host:"a.test",trafficHistory:[point,{...point,end:"2026-11-03"},point]},
    {host:"b.test",trafficHistory:[point,{...point,end:"2026-11-03",sessions:-1}]}
  ],channels:[]},Date.parse("2026-11-20"));
  assert.deepEqual(trafficSeries(model.sites,"2026-11-10"),[{end:point.end,count:2,sessions:8,views:16}]);
  assert.equal(priorEnd("2026-01-23"),"2025-12-23");
  assert.equal(priorEnd("2024-03-31"),"2024-02-29");
  assert.doesNotMatch(JSON.stringify(model),/private/);
  const article={title:"Guide",url:"https://a.test/blog/guide",date:point.end,image:"/blog/images/guide.jpg"};
  assert.equal(connectArticles([article])[0].image,"https://a.test/blog/images/guide.jpg");
  assert.equal(connectArticles([{...article,image:"//outside.test/img.jpg"}])[0].image,undefined);
  assert.equal(estimatedReturn(0,1200,50),null);
  assert.equal(estimatedReturn(23000,0,50),null);
  assert.deepEqual(estimatedReturn(24000,6000,50),{net:6000,percent:100});
});

test("Connect scopes each page link and never shows scheduled copy",()=>{
  const at="2026-12-01T12:00:00Z";
  const channel={name:"Training",platform:"facebook",page:"123456",state:"enabled",
    posts:[{state:"published",at,url:"https://www.facebook.com/123456_987",format:"Photo"},
      {state:"published",at,url:"https://www.facebook.com/999999_123",excerpt:"wrong page"},
      {state:"scheduled",at:"2027-01-01T10:00:00Z",format:"Reel",excerpt:"unpublished"}]};
  const model=marketingFeed({sites:[],channels:[channel]},Date.parse("2026-12-28"));
  assert.equal(model.channels[0].posts.length,2);
  assert.equal(model.channels[0].posts[1].format,"Reel");
  assert.doesNotMatch(JSON.stringify(model),/wrong page|unpublished/);
});
