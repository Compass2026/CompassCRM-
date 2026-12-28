import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

test("internal strategy revisions are team-only, append-only, attributed and scoped to exact client and quarter", async () => {
  const db=new PGlite();
  const actor="00000000-0000-4000-8000-000000000001";
  const a="00000000-0000-4000-8000-000000000010", b="00000000-0000-4000-8000-000000000020", c="00000000-0000-4000-8000-000000000030";
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
      create function public.is_team() returns boolean language sql stable as
        $$ select coalesce(current_setting('test.team',true)='yes',false) $$;
      create table public.clients(id uuid primary key,service_scope text not null);
      insert into public.clients values ('${a}','full'), ('${b}','full'), ('${c}','map_tracking');
      grant select on public.clients to authenticated;
    `);
    const migration=readFileSync("supabase/migrations/20261228180000_client_growth_strategy.sql","utf8");
    await db.exec(migration);
    await db.exec(migration);
    const insert=`insert into public.client_growth_strategy_revisions(client_id,quarter_start,revision,source_url,goal,research_notes,month_one,month_two,month_three,measure_plan,decision_notes)
      values ($1,$2,$3,$4,$5,'Research','Jan','Feb','Mar','Measure','Pending approval') returning revision,recorded_by`;
    const args=[a,"2027-01-01",1,"https://docs.example.test/plan","A goal"];
    await db.exec("set role anon");
    await assert.rejects(db.exec("select * from public.client_growth_strategy_revisions"),{code:"42501"});
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('test.actor',$1,false)",[actor]);
    assert.deepEqual((await db.exec("select * from public.client_growth_strategy_revisions"))[0].rows,[]);
    await assert.rejects(db.query(insert,args),{code:"42501"});
    await db.exec("set test.team='yes'");
    assert.deepEqual((await db.query(insert,args)).rows,[{revision:1,recorded_by:actor}]);
    await assert.rejects(db.query(insert,args),{code:"23505"});
    await assert.rejects(db.query(insert,[a,"2027-01-01",3,args[3],"Skipped version"]),{code:"23505"});
    await assert.rejects(db.query(insert,[a,"2027-02-01",1,args[3],"Wrong quarter"]),{code:"23514"});
    await assert.rejects(db.query(insert,[a,"2027-04-01",1,"javascript:alert(1)","Bad source"]),{code:"23514"});
    await assert.rejects(db.query(insert,[c,"2027-01-01",1,args[3],"Map only"]),{code:"23514"});
    await db.query(insert,[a,"2027-01-01",2,args[3],"Revised A"]);
    await db.query(insert,[b,"2027-01-01",1,args[3],"B goal"]);
    await db.query(insert,[a,"2027-04-01",1,args[3],"Next quarter"]);
    assert.deepEqual((await db.query("select goal from public.client_growth_strategy_revisions where client_id=$1 and quarter_start=$2 order by revision",[a,"2027-01-01"])).rows,[{goal:"A goal"},{goal:"Revised A"}]);
    await assert.rejects(db.exec("update public.client_growth_strategy_revisions set goal='Changed'"),{code:"42501"});
    await assert.rejects(db.exec("delete from public.client_growth_strategy_revisions"),{code:"42501"});
    await assert.rejects(db.exec("insert into public.client_growth_strategy_revisions(recorded_by) values (null)"),{code:"42501"});
    await db.exec("set test.team='no'");
    assert.deepEqual((await db.exec("select * from public.client_growth_strategy_revisions"))[0].rows,[]);
    await db.exec("reset role; set role service_role");
    await assert.rejects(db.exec("select * from public.client_growth_strategy_revisions"),{code:"42501"});
    await db.exec("reset role");
    assert.equal((await db.query("select count(*)::integer as n from public.client_growth_strategy_revisions")).rows[0].n,4);
  } finally { await db.close(); }
});
