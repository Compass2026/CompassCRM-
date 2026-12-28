import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { connectArticles, monthKey, monthRows, reviewQueue } from "../src/lib/compass-connect.ts";

test("Connect uses Central month boundaries and never infers a win from Closed", () => {
  const now = Date.parse("2027-01-01T06:05:00Z");
  const rows = [
    {received_at:"2027-01-01T05:59:59Z",status:"closed"},
    {received_at:"2027-01-01T06:00:00Z",status:"new"},
    {received_at:"2027-02-01T12:00:00Z",status:"contacted"},
  ];
  assert.equal(monthKey(now), "2027-01");
  assert.equal(monthKey(Date.parse("2027-07-01T05:00:00Z")), "2027-07");
  assert.deepEqual(monthRows(rows, "2026-12", now), [rows[0]]);
  assert.deepEqual(monthRows(rows, "2027-01", now), [rows[1]]);
  assert.deepEqual(monthRows(rows, "2027-02", now), []);
  assert.deepEqual(reviewQueue(rows), [rows[1]]);
  assert.equal(reviewQueue(Array(6).fill(rows[1])).length, 4);
});

test("Connect requires a feed and ignores unsafe article links", () => {
  assert.equal(connectArticles(undefined), null);
  assert.equal(connectArticles(null), null);
  assert.deepEqual(connectArticles([]), []);
  const row = {title:"Public",date:"2026-01-15",url:"https://www.example.test/story"};
  const invalid = ["javascript:x", "https://example.test@other.test/path", "//example.test/", "https://example.test/a?token=1"];
  assert.deepEqual(connectArticles([row, ...invalid.map(url=>({...row,url}))]),[{...row,site:"example.test"}]);
});

test("Connect enrollment and published articles are restricted to the active membership",async()=>{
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
    const feed=async()=> (await db.query("select connect_articles from portal_crm_lite")).rows[0]?.connect_articles;
    assert.equal(await feed(),null);
    await assert.rejects(db.exec("select * from connect_pilot_access"),/permission denied/);
    await assert.rejects(db.exec("update portal_crm_lite set portal_enabled=false"),/permission denied/);
    await db.exec(`reset role; insert into connect_pilot_access values ('${ua}','${a}'); set role authenticated;`);
    assert.deepEqual(await feed(),[{title:"Visible",url:"https://www.site.test/a",date:"2025-02-01"}]);
    await db.exec("reset role; update crm_lite_settings set workspace_enabled=false; set role authenticated");
    assert.equal(await feed(),null);
    await db.exec("reset role; update crm_lite_settings set workspace_enabled=true; update inquiry_sources set enabled=false; set role authenticated");
    assert.deepEqual(await feed(),[]);
    await db.exec("reset role; update inquiry_sources set enabled=true; set role authenticated");
    await db.exec(`set sandbox.actor='${ub}'`);
    assert.equal(await feed(),null);
    await db.exec(`reset role; set sandbox.actor='${ua}'; update portal_users set access_scope='full'; set role authenticated`);
    assert.equal(await feed(),null);
    await db.exec("reset role; update portal_users set is_active=false; set role authenticated");
    assert.equal(await feed(),undefined);
  } finally {await db.close();}
});
