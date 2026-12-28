import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { breakdown, hints, primaryLead, intakeSummary } from "../src/lib/connect-sources.ts";
import { monthRows } from "../src/lib/compass-connect.ts";
import { salesSummary } from "../src/lib/connect-sales.ts";

test("Attribution keeps intake separate, groups jobs and reconciles each win by Central month",()=>{
  const same={received_at:"2027-01-01T05:59:59Z",phone:"555",status:"new"};
  const call={...same,id:"call",connect_source:{route:"Phone call",mapped:["gbp"],kind:"opportunity",source:"auto"},
    connect_sale:{stage:"won",outcome:"2027-01-04",agreed:120000}};
  const form={...same,id:"form",page_url:"https://example.test/?utm_source=google&utm_medium=cpc",
    connect_source:{route:"Website form",kind:"linked",primary:"call",source:"auto"}};
  const testLead={...same,id:"test",connect_source:{kind:"test"}};
  const rows=[call,form,testLead,{...same,id:"B",received_at:"2027-01-02T12:00:00Z"},
    {...same,id:"old",received_at:"2026-08-15T12:00:00Z",status:"closed"}];
  function month(key){
    const received=monthRows(rows,key,Date.parse("2027-01-06T12:00:00Z"));
    const stats=salesSummary(rows.filter(primaryLead),received.filter(primaryLead),key);
    const report=breakdown(rows,received,stats.booked);
    for(const view of Object.values(report)){
      assert.equal(view.reduce((n,b)=>n+b.booked,0),stats.revenue);
      assert.equal(view.reduce((n,b)=>n+b.wins,0),stats.booked.length);
    }
    return report;
  }
  const dec=month("2026-12");
  assert.equal(dec.intake.reduce((n,b)=>n+b.received,0),2);
  assert.deepEqual(dec.acquisition.map(b=>[b.label,b.received,b.qualified,b.booked]),[["Unknown",1,1,0]]);
  assert.equal(month("2027-01").acquisition[0].booked,120000);
  assert.equal(month("2027-01").acquisition[0].received,1);
  call.connect_source.source="referral";
  assert.equal(month("2027-01").acquisition[0].label,"Referral");
  assert.equal(month("2027-01").intake[0].label,"Phone call");
  assert.equal(month("2026-08").acquisition[0].qualified,0);
  call.connect_sale={stage:"contacted"};
  assert.equal(month("2027-01").acquisition[0].wins,0);
});
test("No channel guessed from a website, a social click ID, or an untagged phone",()=>{
  const form={connect_source:{route:"Website form"}};
  for(const page_url of ["bad","https://example.com/?fbclid=abc","https://google.com","https://a.test/?utm_source=google"]){
    assert.deepEqual(hints({...form,page_url}),[]);
  }
  assert.deepEqual(hints({connect_source:{route:"Phone call"}}),[]);
  const rows=Array.from({length:201},(_,id)=>({...form,id:String(id),page_url:"https://example.test/?utm_source=facebook&utm_medium=paid_social"}));
  assert.equal(breakdown(rows,rows,[]).acquisition[0].received,201);
  assert.equal(breakdown(rows,rows,[]).acquisition[0].label,"Meta Ads");
});

test("Pilot isolation, linked leads, reversible tests, source history and booking protection",async()=>{
  const db=new PGlite();
  const a=crypto.randomUUID(),b=crypto.randomUUID(),ua=crypto.randomUUID(),ub=crypto.randomUUID(),i=crypto.randomUUID(),other=crypto.randomUUID();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$select current_setting('sandbox.actor')::uuid$$;
      grant usage on schema auth to authenticated;
      create table portal_users(id uuid primary key,client_id uuid,auth_user_id uuid,is_active boolean,access_scope text);
      create function portal_client_id() returns uuid language sql security definer as $$select client_id from public.portal_users where auth_user_id=auth.uid() and is_active limit 1$$;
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
    await db.exec(`
      alter table inquiries add column source_id uuid;
      create table inquiry_sources(id uuid,client_id uuid,kind text);
      create table client_voice_calls(client_id uuid,inquiry_id uuid,to_number text,created_at timestamptz,direction text);
      update inquiries set source_id=id;
      insert into inquiry_sources select id,client_id,'phone_call' from inquiries;
      insert into client_voice_calls values ('${a}','${i}','+13145550101','2025-01-04','inbound');`);
    await db.exec(await readFile(new URL("../supabase/migrations/20261228031500_connect_sources.sql",import.meta.url),"utf8"));
    await db.exec(`insert into connect_private.source_numbers values
      ('${a}','+13145550101','gbp','2025-01-01','2025-02-01'),
      ('${a}','+13145550101','facebook','2025-02-01',null);
      set sandbox.actor='${ua}';set role authenticated`);
    const read=async id=>(await db.query("select * from portal_inquiries where id=$1",[id])).rows[0];
    const review=(id,rev,kind,parent=null,source="auto")=>db.query("select crm_connect_source($1,$2,$3,$4,$5,$6)",[id,rev,kind,parent,source,source==="auto"?"auto":"reported"]);
    const win=(id,rev,amount)=>db.query("select crm_connect_sale($1,$2,(select status from portal_inquiries where id=$1),(select status_changed_at from portal_inquiries where id=$1),'won',null,$3,null,'2025-01-04',false)",[id,rev,amount]);
    assert.deepEqual((await read(i)).connect_source.mapped,["gbp"]);
    await assert.rejects(db.exec("select * from connect_private.source_reviews"),/permission denied/);
    await assert.rejects(review(other,0,"test"),/review_unavailable/);
    await assert.rejects(review(dup,0,"linked",other),/invalid_primary/);
    await review(dup,0,"test");
    await assert.rejects(win(dup,0,120000),/use_primary_lead/);
    await review(dup,1,"linked",i);
    assert.equal((await read(dup)).connect_source.primary,i);
    await assert.rejects(win(dup,0,120000),/use_primary_lead/);
    await assert.rejects(review(i,0,"linked",dup),/resolve_sale_or_links/);
    await review(i,0,"opportunity",null,"referral");
    await assert.rejects(review(i,0,"unreviewed"),/review_changed/);
    await win(i,0,100000);
    await win(i,1,120000);
    const job=await read(i);
    assert.equal(job.connect_sale.agreed,120000);
    assert.equal(job.connect_source.evidence,"reported");
    assert.equal(job.connect_activity.length,3);
    await review(dup,2,"unreviewed");
    await assert.rejects(review(i,1,"test"),/resolve_sale_or_links/);
    await db.exec(`set sandbox.actor='${ub}'`);
    assert.equal((await read(other)).connect_source,null);
    assert.equal(await read(i),undefined);
    await assert.rejects(review(other,0,"test"),/review_unavailable/);
  } finally {await db.close();}
});

test("Dashboard groups forms by site, counts calls separately and ignores linked contacts and tests",()=>{
  const form={connect_source:{route:"Website form"},page_url:"training.test"};
  const intake=intakeSummary([form,form,{...form,page_url:null},
    {connect_source:{route:"Phone call"},page_url:"training.test"},
    {connect_source:{kind:"linked",route:"Phone call"}},
    {connect_source:{kind:"test",route:"Website form"}},{}],host=>host||"Website not recorded");
  assert.deepEqual(intake,{forms:3,calls:1,other:1,sites:[["training.test",2],["Website not recorded",1]]});
  assert.deepEqual(intakeSummary([],String),{forms:0,calls:0,other:0,sites:[]});
});
