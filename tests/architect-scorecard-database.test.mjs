import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
test("additive architect scorecard: legacy preservation, admin-only, structured evidence and append-only history",async()=>{
 const db=new PGlite(); const actor="00000000-0000-4000-8000-000000001001"; try{
 await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; grant usage on schema auth to authenticated;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
  create function public.is_team_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.admin',true)='yes',false) $$;
  create table public.clients (name text,dba text,city text,state text,website_url text,status text);
  grant select on public.clients to authenticated;`);
 await db.exec(readFileSync("supabase/migrations/20261228165500_compass_sales.sql","utf8"));
 await db.exec("set role authenticated");await db.query("select set_config('test.actor',$1,false)",[actor]);await db.exec("set test.admin='yes'");
 const id=(await db.query("insert into public.compass_sales_prospects(name,industry,city,state,website_url,source_url,evidence_note,researched_on,next_action,last_change_note) values ('Example','Trade','Wichita','KS','https://example.test','https://example.test','Public note',current_date,'Review fit','Initial') returning id")).rows[0].id;
 await db.exec("reset role");await db.exec(readFileSync("supabase/migrations/20261230161715_architect_scorecard_evidence.sql","utf8"));
 let row=(await db.query("select architect_cadence,architect_website_review,revision,stage from public.compass_sales_prospects where id=$1",[id])).rows[0];assert.deepEqual(row,{architect_cadence:{},architect_website_review:null,revision:1,stage:"discovered"});
 await db.exec("set role anon");await assert.rejects(db.query("select architect_cadence from public.compass_sales_prospects"),{code:"42501"});await db.exec("reset role;set role authenticated;set test.admin='no'");
 assert.deepEqual((await db.query("select id from public.compass_sales_prospects where id=$1",[id])).rows,[]);
 await db.exec("set test.admin='yes'");
 const e=(count,more={})=>({count,start:"2026-01-01",end:"2026-01-28",source:"https://example.test/blog",complete:true,...more});
 const weights=Object.fromEntries(["clarity","visual","navigation","services","localProof","trust","metadata","semantics","conversion","freshness"].map(k=>[k,8]));
 const website={asOf:"2026-01-29",source:"https://example.test",scope:"Public desktop site only",scores:weights};
 const cadence={social:e(20),blog:e(0),gbp:e(19),pages:e(3)};
 const update="update public.compass_sales_prospects set architect_status='draft',architect_date='2026-01-29',architect_summary='Public sample',architect_cadence=$1,architect_website_review=$2,last_change_note='Measured audit' where id=$3";
 for(const bad of [{blog:e(-1)},{blog:e(1.5)},{blog:e(0,{complete:false})},{blog:e(0,{source:"javascript:alert(1)"})},{blog:e(0,{start:"2026-01-02"})},{blog:e(0,{start:"2026-02-30"})},{blog:e(1),social:e(1,{start:"2025-12-31",end:"2026-01-27"})},{bad:e(2)},{blog:"text"}])await assert.rejects(db.query(update,[JSON.stringify(bad),JSON.stringify(website),id]),{code:"23514"});
 for(const bad of [{...website,scores:{clarity:2}},{...website,scores:{...weights,clarity:11}},{...website,asOf:"2026-01-30"},{...website,scope:""},{...website,source:"file:///secret"}])await assert.rejects(db.query(update,[JSON.stringify(cadence),JSON.stringify(bad),id]),{code:"23514"});
 await db.query(update,[JSON.stringify(cadence),JSON.stringify(website),id]);
 await db.query("update public.compass_sales_prospects set next_action='Review current source',last_change_note='Legacy write omits fields' where id=$1",[id]);
 row=(await db.query("select architect_cadence,architect_website_review,revision,stage,conflict_status from public.compass_sales_prospects where id=$1",[id])).rows[0];assert.deepEqual(row,{architect_cadence:cadence,architect_website_review:website,revision:3,stage:"discovered",conflict_status:"unchecked"});
 const history=(await db.query("select revision,snapshot from public.compass_sales_history where prospect_id=$1 order by revision",[id])).rows;
 assert.equal(history.length,3);assert.deepEqual(history[1].snapshot.architect_cadence,cadence);assert.deepEqual(history[2].snapshot.architect_website_review,website);
 await db.exec("set test.admin='no'");assert.deepEqual((await db.query("update public.compass_sales_prospects set architect_cadence='{}',last_change_note='Unauthorized' where id=$1 returning id",[id])).rows,[]);
 }finally{await db.close()}
});
