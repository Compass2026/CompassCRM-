import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
test("client audit revisions private, immutable, one baseline, no stale revision or cross-client source",async()=>{
 const db=new PGlite(),a="00000000-0000-4000-b000-00000000000a",b="00000000-0000-4000-b000-00000000000b",actor="00000000-0000-4000-a000-000000000001";
 try{
 await db.exec(`create role authenticated;create role anon;create role service_role;create schema auth;grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
 create function public.is_team_admin() returns boolean language sql stable as $$ select current_setting('test.admin',true)='yes' $$;
 create table public.clients (id uuid primary key, service_scope text);
 create function public.compass_architect_website_valid(value jsonb,audit_on date) returns boolean language sql stable as $$ select value is null or jsonb_typeof(value)='object' $$;
 grant execute on function public.compass_architect_website_valid(jsonb,date) to authenticated;
 grant select on public.clients to authenticated;`);
 await db.query("insert into public.clients values($1,'full'),($2,'map_tracking')",[a,b]);
 // Exercise exact deep validator (without prospect ALTER statements in this focused fixture).
 const migration=readFileSync("supabase/migrations/20261230164507_compass_zero_day_audit.sql","utf8");
 const [deepSql,clientSql]=migration.split("-- REVIEW ONLY. Depends on the exact previously applied scorecard validator");
 assert.ok(deepSql&&clientSql);
 const deep=deepSql.split("alter table public.compass_sales_prospects")[0];
 await db.exec(deep);
 await db.exec("-- Client audit ledger"+clientSql);
 await db.exec("set role authenticated;set test.admin='yes'");await db.query("select set_config('test.actor',$1,false)",[actor]);
 const finding={status:"mixed",observed_on:"2026-01-02",source_kind:"client_record",source:"/clients/"+a+"/growth",observation:"Synthetic property access",scope:"Synthetic client only",corrective_action:"Check again"};
 const insert="insert into client_visibility_audit_revisions(client_id,revision,kind,evidence,change_note) values($1,$2,$3,$4,'synthetic')";
 const put=(id,revision,kind,evidence)=>db.query(insert,[id,revision,kind,JSON.stringify(evidence)]);
 await assert.rejects(put(a,1,"baseline",{}),{code:"23514"});
 await assert.rejects(put(b,1,"finding",{gsc:finding}),{code:"23514"});
 await put(a,1,"finding",{gsc:finding});
 await assert.rejects(put(a,1,"finding",{gsc:finding}),{code:"23505"});
 await assert.rejects(put(a,2,"baseline",{gsc:{...finding,observation:"changed"}}),{code:"23514"});
 await put(a,2,"baseline",{gsc:finding});
 await assert.rejects(put(a,3,"baseline",{gsc:finding}),{code:"23514"});
 await assert.rejects(put(a,3,"finding",{gsc:{...finding,observation:"changed"},ga4:finding}),{code:"23514"});
 await assert.rejects(put(a,3,"finding",{}),{code:"23514"});
 await put(a,3,"finding",{gsc:{...finding,observation:"Follow-up"}});
 const baseline=(await db.query("select evidence from client_visibility_audit_revisions where client_id=$1 and kind='baseline'",[a])).rows[0];
 assert.deepEqual(baseline.evidence,{gsc:finding});
 assert.deepEqual((await db.query("select revision,recorded_by from client_visibility_audit_revisions where client_id=$1 order by revision",[a])).rows,[1,2,3].map(revision=>({revision,recorded_by:actor})));
 assert.deepEqual((await db.query("select revision from client_visibility_audit_revisions where client_id=$1",[b])).rows,[]);
 await assert.rejects(db.query("update client_visibility_audit_revisions set kind='baseline' where client_id=$1",[a]),{code:"42501"});
 await assert.rejects(db.query("delete from client_visibility_audit_revisions where client_id=$1",[a]),{code:"42501"});
 await db.exec("set test.admin='no'");
 assert.deepEqual((await db.query("select revision from client_visibility_audit_revisions")).rows,[]);
 await assert.rejects(put(b,1,"finding",{gsc:{...finding,source:"/clients/"+b+"/growth"}}),{code:"42501"});
 await db.exec("reset role;set role anon");
 await assert.rejects(db.query("select * from client_visibility_audit_revisions"),{code:"42501"});
 }finally{await db.close();}
});
