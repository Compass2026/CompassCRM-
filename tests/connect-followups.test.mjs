import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { centralDay, dueLabel, pageOf, reminders, repeatIds, leadHistory } from "../src/lib/connect-followups.ts";

test("Central calendar dates, overdue ordering and paused reminders",()=>{
  assert.equal(centralDay(Date.parse("2026-12-28T05:59:00Z")),"2026-12-27");
  assert.equal(centralDay(Date.parse("2026-07-01T05:00:00Z")),"2026-07-01");
  assert.equal(dueLabel("2026-12-27","2026-12-27"),"Today");
  assert.match(dueLabel("2026-12-26","2026-12-27"),/Overdue/);
  const lead=(due,status="new",action="scheduled")=>({status,connect_followup:{due,action}});
  const rows=[lead("2027-01-02"),lead("2026-12-22","closed"),lead("2026-12-21","new","completed"),lead("2026-12-27")];
  assert.deepEqual(reminders(rows),[rows[3],rows[0]]);
});

test("Review repeat contacts without merging, including later pages",()=>{
  const rows=Array.from({length:233},(_,id)=>({id:String(id)}));
  rows[2].email="TEST@example.test";rows[232].email="test@example.test";
  rows[201].phone_e164="+13145550100";rows[1].phone_e164=rows[201].phone_e164;
  assert.deepEqual([...repeatIds(rows)].sort(),["1","2","201","232"]);
  assert.equal(pageOf(rows,10).items.at(-1).id,"232");
  assert.equal(pageOf(rows,11).page,10);
  assert.equal(pageOf([],2).page,1);
  assert.equal(rows.length,233);
});
test("notes are represented once, together with status and channel activity",()=>{
  const lead={name:"Example",received_at:"2026-10-01",connect_activity:[{at:"2026-10-04",label:"Incoming call"}]};
  const list=leadHistory(lead,[{created_at:"2026-10-02",body:"Call Friday",author_name:"A"}],
    [{kind:"note_added",created_at:"2026-10-02"},{kind:"status_changed",created_at:"2026-10-03",to_status:"contacted"}]);
  assert.deepEqual(list.map(e=>e.label),["Incoming call","Status changed","Note · A","Inquiry received"]);
});

test("Follow-up revisions, scoped activity and revoked access",async()=>{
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
      create table client_voice_calls(client_id uuid,inquiry_id uuid,direction text,status text,duration integer,created_at timestamptz default now());
      create table client_email_threads(id uuid,client_id uuid,inquiry_id uuid);
      create table client_email_messages(thread_id uuid,client_id uuid,status text,delivery_status text,message_at timestamptz default now());
      create table communication_messages(client_id uuid,inquiry_id uuid,direction text,provider_status text,from_e164 text,to_e164 text,created_at timestamptz default now());
      insert into portal_users values ('${ua}','${a}','${ua}',true,'leads_only'), ('${ub}','${b}','${ub}',true,'leads_only');
      insert into crm_lite_settings values ('${a}',true,true,true),('${b}',true,true,true);
      insert into connect_pilot_access values ('${ua}','${a}');
      insert into inquiries(id,client_id,phone_e164) values ('${i}','${a}','+13145550100'),('${other}','${b}','+13145550100');
      insert into client_voice_calls values ('${a}','${i}','inbound','completed',24),('${a}','${i}','outbound','prepared',null);
      insert into client_email_threads values ('${i}','${a}','${i}');
      insert into client_email_messages values ('${i}','${a}','accepted','delivered'),('${i}','${b}','received','wrong');
      insert into communication_messages values ('${a}',null,'inbound','received','+13145550100',null), ('${b}',null,'inbound','wrong','+13145550100',null);
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261228014000_connect_followups.sql",import.meta.url),"utf8"));
    const save=(id,version,action,date="2027-01-01")=>db.query("select crm_connect_followup($1,$2,$3,$4,'Call')",[id,version,action,date]);
    const read=async()=> (await db.query("select connect_followup f,connect_activity history from portal_inquiries")).rows[0];
    await db.exec(`set sandbox.actor='${ua}'; set role authenticated`);
    await assert.rejects(db.exec("select * from connect_followups"),/permission denied/);
    await assert.rejects(save(other,0,"scheduled"),/followup_unavailable/);
    await assert.rejects(save(i,0,"completed"),/invalid_followup/);
    await save(i,0,"scheduled");
    await assert.rejects(save(i,0,"scheduled"),/followup_changed/);
    await save(i,1,"rescheduled","2027-01-02");
    assert.equal((await read()).f.due,"2027-01-02");
    await save(i,2,"completed",null);
    const {f,history}=await read();
    assert.equal(f.action,"completed");assert.equal(f.revision,3);
    assert.equal(history.length,6);
    assert.deepEqual(history.map(h=>h.label).sort(),["Follow-up completed","Follow-up rescheduled","Follow-up scheduled","Incoming call","Incoming text","Outgoing email"]);
    assert.ok(!JSON.stringify(history).includes("wrong"));
    await save(i,3,"scheduled");
    await db.exec(`set sandbox.actor='${ub}'`);
    assert.equal((await read()).history,null);
    await assert.rejects(save(other,0,"scheduled"),/followup_unavailable/);
    await db.exec(`reset role;delete from connect_pilot_access; set sandbox.actor='${ua}'; set role authenticated`);
    assert.equal((await read()).f,null);
    await assert.rejects(save(i,4,"completed"),/followup_unavailable/);
  } finally {await db.close();}
});
