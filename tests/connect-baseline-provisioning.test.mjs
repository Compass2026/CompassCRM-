import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("persistent baseline candidate is scoped, idempotent, inactive by default and leaves pilot grants unchanged", async () => {
  const db = new PGlite();
  const a=crypto.randomUUID(),b=crypto.randomUUID(),missing=crypto.randomUUID(),
    admin=crypto.randomUUID(),staff=crypto.randomUUID(),userA=crypto.randomUUID(),userB=crypto.randomUUID(),
    memberA=crypto.randomUUID(),memberB=crypto.randomUUID(),adminId=crypto.randomUUID(),staffId=crypto.randomUUID();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role; create schema auth;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('sandbox.actor',true),'')::uuid$$;
      grant usage on schema auth to anon,authenticated;
      create table public.clients(id uuid primary key);
      create table public.team_members(id uuid primary key,auth_user_id uuid unique,role text);
      create table public.portal_users(id uuid primary key,client_id uuid references clients(id),auth_user_id uuid,is_active boolean,access_scope text);
      create table public.crm_lite_settings(client_id uuid primary key,enabled boolean,portal_enabled boolean,workspace_enabled boolean);
      create table public.connect_pilot_access(portal_user_id uuid primary key references portal_users(id),client_id uuid references clients(id));
      create function public.portal_client_id() returns uuid language sql stable security definer set search_path=pg_catalog,pg_temp
        as $$select u.client_id from public.portal_users u where u.auth_user_id=auth.uid() and u.is_active limit 1$$;
      insert into clients values ('${a}'),('${b}');
      insert into team_members values ('${adminId}','${admin}','admin'),('${staffId}','${staff}','member');
      insert into portal_users values ('${memberA}','${a}','${userA}',true,'leads_only'),('${memberB}','${b}','${userB}',true,'leads_only');
      insert into crm_lite_settings values ('${a}',true,true,true),('${b}',true,true,true);
      insert into connect_pilot_access values ('${memberA}','${a}');
    `);
    await db.exec(await readFile(new URL("./fixtures/connect-baseline-provisioning.sql",import.meta.url),"utf8"));
    const as = actor => db.exec(`reset role;set sandbox.actor='${actor}';set role authenticated`);
    const prepare = (client,zone) => db.query("select public.connect_baseline_prepare($1,$2) v",[client,zone]);
    const read = async client => (await db.query("select public.connect_baseline_read($1) v",[client])).rows[0].v;
    await as(admin);
    assert.equal(await read(a),null);
    await assert.rejects(prepare(missing,"UTC"),/baseline_unavailable/);
    await assert.rejects(prepare(a,"Not/A_Zone"),/invalid_timezone/);
    const first=(await prepare(a,"America/Chicago")).rows[0].v;
    assert.equal(first.state,"prepared_not_activated");
    assert.equal(first.outbound_enabled,false);
    assert.equal(first.billing_enabled,false);
    assert.equal(first.ai_actions_enabled,false);
    assert.deepEqual((await prepare(a,"America/Chicago")).rows[0].v,first);
    await assert.rejects(prepare(a,"America/Los_Angeles"),/baseline_already_prepared_with_different_timezone/);
    const second=(await prepare(b,"America/Los_Angeles")).rows[0].v;
    assert.equal(second.client_id,b);
    assert.equal(second.time_zone,"America/Los_Angeles");
    await assert.rejects(db.exec("select * from connect_baseline_private.baseline_settings"),/permission denied/);
    await as(staff);
    assert.equal(await read(a),null);
    await assert.rejects(prepare(a,"America/Chicago"),/baseline_unavailable/);
    await as(userA);
    assert.deepEqual(await read(a),first);
    assert.equal(await read(b),null);
    await assert.rejects(prepare(b,"UTC"),/baseline_unavailable/);
    await as(userB); // existing portal membership without Connect grant
    assert.equal(await read(b),null);
    assert.equal(await read(a),null);
    await db.exec(`reset role;delete from connect_pilot_access where portal_user_id='${memberA}'`);
    await as(userA);
    assert.equal(await read(a),null);
    await db.exec(`reset role;insert into connect_pilot_access values ('${memberA}','${a}');update portal_users set is_active=false where id='${memberA}'`);
    await as(userA);
    assert.equal(await read(a),null);
    await db.exec("reset role");
    assert.equal(Number((await db.query("select count(*) total from connect_baseline_private.baseline_settings")).rows[0].total),2);
    assert.equal(Number((await db.query("select count(*) total from connect_pilot_access")).rows[0].total),1);
    await db.exec("set role anon");
    await assert.rejects(db.query("select public.connect_baseline_read($1)",[a]),/permission denied/);
  } finally { await db.close(); }
});
