import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { cents, usd, salesStage, salesSummary } from "../src/lib/connect-sales.ts";
import { reminders } from "../src/lib/connect-followups.ts";

test("Dollar input preserves cents and rejects unsupported values",()=>{
  assert.equal(cents("$12,456.70"),1245670);
  assert.equal(usd(cents("0.01")),"$0.01");
  for(const v of ["","1,23","1.009","1e2","-20","0","1000000000"]) assert.equal(cents(v),null);
});
test("Conversion follows intake, revenue follows the win date, only current outcomes count",()=>{
  const old={id:"1",status:"closed",connect_sale:{stage:"won",outcome:"2026-12-20",agreed:45001}};
  const next={id:"2",status:"closed",connect_sale:{stage:"won",outcome:"2027-01-01",agreed:20000}};
  const unknown={id:"3",status:"closed"};
  const open={id:"4",status:"contacted",connect_sale:{stage:"estimate",estimate:12345}};
  const all=[old,old,next,unknown,open], cohort=[next,unknown];
  assert.equal(salesStage(unknown),"closed");
  assert.deepEqual(salesSummary(all,cohort,"2026-12"),{converted:1,conversion:"50.0%",booked:[old],revenue:45001,outstanding:12345});
  assert.equal(salesSummary(all,[],"2027-01").revenue,20000);
});
test("Portal sales, corrections, isolation, duplicate protection and reopening",async()=>{
  const db=new PGlite();
  const a=crypto.randomUUID(),b=crypto.randomUUID(),ua=crypto.randomUUID(),ub=crypto.randomUUID(),i=crypto.randomUUID(),other=crypto.randomUUID();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$select current_setting('sandbox.actor')::uuid$$;
      grant usage on schema auth to authenticated;
      create table portal_users(id uuid primary key,client_id uuid,auth_user_id uuid,is_active boolean,access_scope text);
      create function portal_client_id() returns uuid language sql security definer as $$select client_id from portal_users where auth_user_id=auth.uid() and is_active limit 1$$;
      create table crm_lite_settings(client_id uuid,enabled boolean,portal_enabled boolean,workspace_enabled boolean);
      create table connect_pilot_access(portal_user_id uuid,client_id uuid);
      create table inquiries(id uuid,client_id uuid, name text,email text,phone text,phone_e164 text,location text,
        service_type text,budget text,message text,page_url text,submitted_at timestamptz,
        received_at timestamptz default '2025-01-01',status text default 'new',status_changed_at timestamptz,unique(id,client_id));
      insert into portal_users values ('${ua}','${a}','${ua}',true,'leads_only'), ('${ub}','${b}','${ub}',true,'leads_only');
      insert into crm_lite_settings values ('${a}',true,true,true),('${b}',true,true,true);
      insert into connect_pilot_access values ('${ua}','${a}');
      insert into inquiries(id,client_id,phone_e164) values ('${i}','${a}','+13145550100'),('${other}','${b}','+13145550100');
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261228014000_connect_followups.sql",import.meta.url),"utf8"));
    const dup=crypto.randomUUID();
    await db.exec(`
      insert into inquiries(id,client_id,phone_e164) values ('${dup}','${a}','+13145550100');
      create function crm_inquiry_set_status(p uuid,s text,expected text) returns void language sql as $$
        update inquiries set status=s,status_changed_at=clock_timestamp() where id=p and status=expected and status<>s
      $$;`);
    await db.exec(await readFile(new URL("../supabase/migrations/20261228021000_connect_sales.sql",import.meta.url),"utf8"));
    await db.exec(`set sandbox.actor='${ua}';set role authenticated`);
    const read=async(id=i)=>(await db.query("select id,status,connect_sale,connect_followup,connect_activity from portal_inquiries where id=$1",[id])).rows[0];
    const save=(stage,rev,{id=i,estimate=75000,agreed=null,reason=null,date=null,distinct=false}={})=>
      db.query("select crm_connect_sale($1,$2,(select status from portal_inquiries where id=$1),(select status_changed_at from portal_inquiries where id=$1),$3,$4,$5,$6,$7,$8)",[id,rev,stage,estimate,agreed,reason,date,distinct]);
    const win={agreed:61234,date:"2025-03-01"};
    await assert.rejects(db.exec("select * from connect_sales"),/permission denied/);
    await assert.rejects(save("won",0,{id:other,...win}),/sale_unavailable/);
    await assert.rejects(save("won",0,{...win,date:"2024-10-01"}),/invalid_sale/);
    await assert.rejects(save("won",0,{...win,date:"2099-10-01"}),/invalid_sale/);
    await assert.rejects(save("estimate",0,{estimate:null}),/invalid_sale/);
    await db.query("select crm_connect_followup($1,0,'scheduled','2025-02-02','Review')",[i]);
    await save("estimate",0);
    assert.equal((await read()).status,"contacted");
    await save("won",1,win);
    assert.equal(reminders([await read()]).length,0);
    await assert.rejects(save("won",1,win),/sale_changed/);
    await assert.rejects(save("won",0,{id:dup,...win}),/possible_duplicate/);
    await save("won",2,{...win,agreed:45678});
    const corrected=await read();
    assert.equal(salesSummary([corrected],[corrected],"2025-03").revenue,45678);
    assert.equal(corrected.connect_activity.length,4);
    await save("won",0,{id:dup,...win,distinct:true});
    await save("contacted",3);
    assert.equal(reminders([await read()]).length,1);
    await assert.rejects(save("lost",4,{date:win.date}),/invalid_sale/);
    await save("lost",4,{date:win.date,reason:"Timing"});
    assert.equal((await read()).connect_sale.reason,"Timing");
    assert.equal((await read()).connect_sale.agreed,null);
    await db.exec(`reset role;update inquiries set status='new',status_changed_at=now() where id='${dup}';set role authenticated`);
    assert.equal(salesStage(await read(dup)),"new");
    await db.exec(`reset role;delete from connect_pilot_access;set role authenticated`);
    assert.equal((await read()).connect_sale,null);
    assert.equal((await read()).connect_activity,null);
    await assert.rejects(save("new",5),/sale_unavailable/);
  } finally {await db.close();}
});
