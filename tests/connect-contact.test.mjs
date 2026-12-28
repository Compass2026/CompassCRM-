import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { matchingContacts } from "../src/lib/connect-followups.ts";

test("related inquiries require a shared nonempty email or normalized phone within the client",()=>{
  const a={id:1,client_id:1,email:"Pat@example.test",phone_e164:"+13145550112"};
  const rows=[a,{...a,id:2,phone_e164:null,email:" pat@example.test "},{...a,id:3,email:null},
    {...a,id:4,client_id:2},{id:5,client_id:1}];
  assert.deepEqual(matchingContacts(a,rows).map(r=>r.id),[2,3]);
  assert.deepEqual(matchingContacts({id:6,client_id:1},rows),[]);
});

test("first contact uses confirmed provider events, preserves sales, and respects pilot scope",async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const migration=await readFile(new URL("../supabase/migrations/20261228044500_connect_contact_events.sql",import.meta.url),"utf8");
  await db.exec(`
    create role anon; create role authenticated; create schema connect_private;
    create table portal_users(id int,client_id int,auth_user_id int,is_active boolean,access_scope text);
    create table connect_pilot_access(portal_user_id int,client_id int);
    create table crm_lite_settings(client_id int,enabled boolean,workspace_enabled boolean,portal_enabled boolean);
    create table inquiries(id int,client_id int,status text,status_changed_at timestamptz,received_at timestamptz);
    create table inquiry_events(client_id int,inquiry_id int,kind text,from_status text,to_status text,actor_kind text,actor_name text);
    create table connect_sales(client_id int,inquiry_id int,revision int,stage text,estimate_cents bigint,status_at timestamptz);
    create table connect_private.latest_review(client_id int,inquiry_id int,kind text);
    create table client_email_threads(id int,client_id int,inquiry_id int);
    create table client_email_messages(id int,client_id int,thread_id int,message_at timestamptz,actor_id int,status text,provider_message_id text,delivery_status text);
    create table communication_messages(id int,client_id int,inquiry_id int,created_at timestamptz,client_actor_id int,direction text,provider_message_sid text,provider_status text);
    create table client_voice_calls(id int,client_id int,inquiry_id int,created_at timestamptz,actor_id int,direction text,provider_sid text,status text,duration int,callback_request_id int,callback_phase text);
    insert into portal_users values(3,1,7,true,'leads_only');
    insert into connect_pilot_access values(3,1);
    insert into crm_lite_settings values(1,true,true,true),(2,true,true,true);
    insert into inquiries select n,1,'new',null,now()-interval '1 day' from generate_series(1,11)n;
    insert into inquiries values(12,2,'new',null,now()-interval '1 day');
    update inquiries set status='closed' where id=10;
    insert into connect_sales values(1,2,1,'new',50000,null);
    insert into connect_private.latest_review values(1,8,'linked'),(1,9,'test');
    ${migration.split("create or replace view connect_private.lead_data")[0]}
    insert into client_email_threads values(1,1,1);
    insert into client_email_messages values(1,1,1,now(),7,'accepted',null,null);
    insert into communication_messages values(2,1,2,now(),7,'outbound','SM1','queued');
    insert into client_voice_calls values(3,1,3,now(),7,'outbound','CA3','in-progress',null,5,'calling_owner'),
      (4,1,4,now(),null,'inbound','CA4','no-answer',0,null,null);
    insert into communication_messages select id,client_id,id,now(),case when id=6 then 8 else 7 end,
      'outbound','SM'||id,case when id=5 then 'failed' else 'sent' end from inquiries where id>=5 and id<>7 and id<>11;
    insert into communication_messages values(7,1,7,now()-interval '2 days',7,'outbound','SM7','sent');
    update portal_users set is_active=false;
    insert into communication_messages values(11,1,11,now(),7,'outbound','SM11','sent');
    update portal_users set is_active=true;
  `);
  const changes=async()=> (await db.query("select inquiry_id from inquiry_events order by inquiry_id")).rows.map(r=>r.inquiry_id);
  assert.deepEqual(await changes(),[]);
  await db.exec(`
    update client_email_messages set provider_message_id='mail1';
    update communication_messages set provider_status='sent' where id=2;
    update communication_messages set provider_status='delivered' where id=2;
    update client_voice_calls set callback_phase='connected' where id=3;
    update client_voice_calls set status='completed',duration=35 where id=4;
  `);
  assert.deepEqual(await changes(),[1,2,3,4]);
  assert.deepEqual((await db.query("select id from inquiries where status='contacted' order by id")).rows.map(r=>r.id),[1,2,3,4]);
  assert.equal((await db.query("select estimate_cents::int as amount from connect_sales where revision=2 and stage='contacted'")).rows[0].amount,50000);
});
