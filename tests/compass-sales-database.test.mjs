import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

test("agency sales migration is admin only, deduplicated and append-only, with guarded transitions and suppression", async()=>{
  const db=new PGlite();
  const actor="00000000-0000-4000-8000-000000001001";
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
      create function public.is_team_admin() returns boolean language sql stable as
        $$ select coalesce(current_setting('test.admin',true)='yes',false) $$;
      create table public.clients (name text,dba text,city text,state text,website_url text,status text);
      insert into public.clients values ('Existing example',null,'Wichita','KS','https://existing.example.test','active');
      grant select on public.clients to authenticated;
    `);
    await db.exec(readFileSync("supabase/migrations/20261228165500_compass_sales.sql","utf8"));
    await db.exec("set role anon");
    await assert.rejects(db.exec("select * from public.compass_sales_prospects"),{code:"42501"});
    await db.exec("reset role;set role authenticated");
    await db.query("select set_config('test.actor',$1,false)",[actor]);
    const intake=`insert into public.compass_sales_prospects(name,industry,city,state,website_url,source_url,evidence_note,researched_on,next_action,last_change_note)
      values ($1,'HVAC','Wichita','KS',$2,'https://directory.example.test','Verified weak estimate flow',current_date,'Check fit','Initial source') returning id`;
    await assert.rejects(db.query(intake,["Example Heating","https://example.test"]),{code:"42501"});
    await db.exec("set test.admin='yes'");
    await assert.rejects(db.query(intake,["New name","https://www.existing.example.test/about"]),{code:"23505"});
    const id=(await db.query(intake,["Example Heating","https://www.example.test/services"])).rows[0].id;
    await assert.rejects(db.query(intake,["Different name","https://example.test/"]),{code:"23505"});
    await assert.rejects(db.query(intake,["EXAMPLE HEATING!",null]),{code:"23505"});
    let row=(await db.query("select id,stage,revision,created_by,updated_by,fit_score from public.compass_sales_prospects where id=$1",[id])).rows[0];
    assert.deepEqual(row,{id,stage:"discovered",revision:1,created_by:actor,updated_by:actor,fit_score:null});
    await assert.rejects(db.query("update public.compass_sales_prospects set stage='contacted',last_change_note='Skipped' where id=$1",[id]),{code:"23514"});
    await assert.rejects(db.query("update public.compass_sales_prospects set stage='qualified',last_change_note='No score' where id=$1",[id]),{code:"23514"});
    await db.query(`update public.compass_sales_prospects set stage='qualified',fit_score=90,fit_note='Verified opportunity',
      conflict_status='clear',conflict_note='Screened',business_email='owner@example.test',contact_source_url='https://example.test/contact',
      last_change_note='Qualified with evidence' where id=$1`,[id]);
    await assert.rejects(db.query("update public.compass_sales_prospects set architect_status='ready_for_sales',architect_date=current_date,architect_summary='Audit direction',last_change_note='Missing result' where id=$1",[id]),{code:"23514"});
    await db.query("update public.compass_sales_prospects set architect_status='ready_for_sales',architect_date=current_date,architect_summary='Audit direction',architect_result_url='https://executive.example.test/tasks/audit',last_change_note='Verified audit result' where id=$1",[id]);
    await db.query("update public.compass_sales_prospects set stage='outreach_approved',last_change_note='Explicitly recorded approval' where id=$1",[id]);
    await db.query("update public.compass_sales_prospects set stage='contacted',last_change_note='Actual manual contact recorded' where id=$1",[id]);
    await db.query("update public.compass_sales_prospects set suppression_reason='Opt out',last_change_note='Received opt out' where id=$1",[id]);
    row=(await db.query("select stage,revision,suppression_reason,suppressed_at,next_action from public.compass_sales_prospects where id=$1",[id])).rows[0];
    assert.equal(row.stage,"lost");
    assert.equal(row.revision,6);
    assert.equal(row.next_action,"");
    assert.ok(row.suppressed_at);
    await assert.rejects(db.query("update public.compass_sales_prospects set suppression_reason=null,last_change_note='Clear' where id=$1",[id]),{code:"23514"});
    await assert.rejects(db.query("update public.compass_sales_prospects set stage='qualified',last_change_note='Reopen' where id=$1",[id]),{code:"23514"});
    await assert.rejects(db.query("update public.compass_sales_prospects set created_by=$1 where id=$2",[actor,id]),{code:"42501"});
    const h=(await db.query("select actor_id,revision,event_kind,to_stage from public.compass_sales_history where prospect_id=$1 order by revision",[id])).rows;
    assert.deepEqual(h.map(x=>x.to_stage),["discovered","qualified","qualified","outreach_approved","contacted","lost"]);
    assert.ok(h.every(x=>x.actor_id===actor));
    assert.equal(h[2].event_kind,"architect_audit");
    const audit=(await db.query("select snapshot->>'architect_result_url' as link from public.compass_sales_history where prospect_id=$1 and event_kind='architect_audit'",[id])).rows[0];
    assert.equal(audit.link,"https://executive.example.test/tasks/audit");
    await assert.rejects(db.query("delete from public.compass_sales_history where prospect_id=$1",[id]),{code:"42501"});
    await assert.rejects(db.query("insert into public.compass_sales_history(prospect_id,revision,actor_id,to_stage,change_note,snapshot) values ($1,99,$2,'won','Fabricated','{}')",[id,actor]),{code:"42501"});
    await db.exec("set test.admin='no'");
    assert.deepEqual((await db.exec("select id from public.compass_sales_prospects"))[0].rows,[]);
    assert.deepEqual((await db.exec("select prospect_id from public.compass_sales_history"))[0].rows,[]);
  } finally { await db.close(); }
});
