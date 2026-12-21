import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

test("team access, accurate status provenance, and client isolation in the Business Profiles migration", async () => {
  const db = new PGlite();
  const client = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";
  const actor = "00000000-0000-4000-8000-000000000003";
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
      grant usage on schema auth to authenticated;
      create function public.is_team() returns boolean language sql stable as
        $$ select coalesce(current_setting('test.is_team',true) = 'yes', false) $$;
      create table public.clients (id uuid primary key);
      insert into public.clients values ('${client}'), ('${other}');
      insert into auth.users values ('${actor}');
    `);
    await db.exec(readFileSync("supabase/migrations/20261221001211_client_business_profiles.sql", "utf8"));
    await db.exec("set role anon");
    await assert.rejects(db.exec("select * from public.client_business_profiles"), { code: "42501" });
    await db.exec("reset role; set role authenticated");
    const upsert = `
      insert into public.client_business_profiles (client_id, provider, access_status, scope_note)
      values ($1, $2, $3, $4) on conflict (client_id, provider) do update
      set access_status=excluded.access_status, scope_note=excluded.scope_note
    `;
    await assert.rejects(db.query(upsert, [client, "bbb", "unchecked", ""]), { code: "42501" });
    await db.query("select set_config('test.is_team', 'yes', false), set_config('test.actor',$1,false)", [actor]);
    await assert.rejects(db.query(upsert, [client, "made_up", "unchecked", ""]), { code: "23514" });
    await assert.rejects(db.query(upsert, [client, "bbb", "verified", ""]), { code: "23514" });
    await db.query(upsert, [client, "bbb", "verified", "Agency manager for this profile"]);
    await db.query(upsert, [other, "bbb", "no_access", ""]);
    const read = "select * from public.client_business_profiles where client_id=$1";
    const first = (await db.query(read, [client])).rows[0];
    assert.equal(first.access_status, "verified");
    assert.equal(first.checked_by, actor);
    assert.ok(first.checked_at);
    assert.equal((await db.query(read, [other])).rows[0].access_status, "no_access");
    await assert.rejects(db.query("update public.client_business_profiles set provider='bing_places' where client_id=$1", [client]), { code: "23514" });
    await db.query(upsert, [client, "bbb", "unchecked", ""]);
    assert.equal((await db.query(read, [client])).rows[0].checked_by, null);
    await db.exec("set test.is_team='no'");
    assert.equal((await db.query(read, [client])).rows.length, 0);
  } finally {
    await db.close();
  }
});
