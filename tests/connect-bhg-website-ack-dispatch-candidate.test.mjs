import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const uuid=()=>crypto.randomUUID();
const sql=await readFile(new URL("../docs/connect-bhg-website-automation-candidate.sql",import.meta.url),"utf8");
const existing=await readFile(new URL("./fixtures/bhg-automation-existing-contract.sql",import.meta.url),"utf8");
test("private website acknowledgment reservation, synthetic only",async t=>{
 const db=new PGlite();
 const a=uuid(),b=uuid(),manager=uuid(),managerUser=uuid(),other=uuid(),otherUser=uuid(),rep=uuid(),repUser=uuid(),portal=uuid(),portalB=uuid(),source=uuid(),sourceB=uuid(),num=uuid(),account=uuid(),service=uuid(),profile=uuid();
 const q=async(statement,params=[])=> (await db.query(statement,params)).rows;
 const scalar=async(statement,params=[])=>Object.values((await q(statement,params))[0])[0];
 const auth=async(user)=>{await db.exec("reset role");await q("select set_config('sandbox.actor',$1,false)",[user]);await db.exec("set role authenticated")};
 const root=async()=>db.exec("reset role");
 const classify=(i,category="customer_inquiry",client=a,receipt=i.receipt,request=i.request)=>scalar("select public.connect_bhg_website_automation_classify($1,$2,$3,$4,$5)",[client,i.id,receipt,category,request]);
 const status=(i,c=a)=>scalar("select public.connect_bhg_website_automation_status($1,$2)",[c,i.id]);
 const queue=(c=a)=>scalar("select public.connect_bhg_website_automation_queue($1)",[c]);
 const lead=async({client=a,src=source,age=0,name="Buyer",message="Forklift training",state="new",kind="received",actor="website",care=true,phone="+1555000"+String(++n).padStart(4,"0"),contact=uuid(),category="granted",consentVersion="approved-v1"}={})=>{
   await root();
   const id=uuid(),receipt=uuid(),request=uuid(),consent=uuid();
   await q("insert into contacts(id,client_id,phone_e164) values($1,$2,$3) on conflict(id) do nothing",[contact,client,phone]);
   await q("insert into inquiries values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()-($9::int*interval '1 hour'),$10)",[id,client,src,"submission-"+id,"hash",contact,name,message,age,state]);
   await q("update inquiries set phone_e164=$1 where id=$2",[phone,id]);
   await q("insert into inquiry_events values($1,$2,$3,$4,$5,'new','{}',clock_timestamp()-($6::int*interval '1 hour'))",[receipt,client,id,kind,actor,age]);
   if(care){
    await q("insert into communication_consents values($1,$2,$3,$4,'sms_customer_care','granted',$5,clock_timestamp(),null)",[consent,client,contact,phone,consentVersion]);
    await q("insert into inquiry_events values($1,$2,$3,'sms_consent','website',null,jsonb_build_object('consent_id',$4::text,'outcome',$5::text,'disclosure_version',$6::text),clock_timestamp())",[uuid(),client,id,consent,category,consentVersion]);
   }
   return {id,receipt,request,phone,contact,consent};
 };
 let n=0;
 try {
  // Minimal, synthetic contract fixture; no production rows or provider calls.
  // Existing canonical assignment and staff validity functions are exact read-only definitions,
  // executed against fictional schema-compatible subjects.
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema auth;create schema connect_baseline_private;create schema connect_private;
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('sandbox.actor',true),'')::uuid$$;
   grant usage on schema auth to authenticated;
   create table public.clients(id uuid primary key,status text,service_scope text);
   create table public.crm_lite_settings(client_id uuid,enabled boolean,workspace_enabled boolean,portal_enabled boolean);
   create table public.portal_users(id uuid primary key,client_id uuid,auth_user_id uuid,is_active boolean,access_scope text);
   create table public.connect_pilot_access(portal_user_id uuid,client_id uuid);
   create table public.team_members(auth_user_id uuid);
   create table connect_baseline_private.staff_identity_links(staff_id uuid,original_auth_user_id uuid);
   create table connect_baseline_private.auth_identity_space(auth_user_id uuid,identity_space text);
   create table connect_baseline_private.bhg_staff_pilot(client_id uuid,enabled boolean,manager_portal_user_id uuid);
   create table connect_baseline_private.staff_members(id uuid primary key,client_id uuid,auth_user_id uuid,active boolean,role text,legacy_manager_portal_id uuid);
   create table connect_baseline_private.lead_assignments(inquiry_id uuid,client_id uuid,revision int,request_id uuid,expected_revision int,assigned_member_id uuid,actor_member_id uuid,primary key(inquiry_id,revision),unique(client_id,request_id));
   create table public.inquiry_sources(id uuid primary key,client_id uuid,enabled boolean,kind text);
   create table public.inquiries(id uuid primary key,client_id uuid,source_id uuid,submission_id text,payload_sha256 text,contact_id uuid,name text,message text,received_at timestamptz,status text,phone_e164 text,unique(id,client_id));
   create table public.inquiry_events(id uuid primary key,client_id uuid,inquiry_id uuid,kind text,actor_kind text,to_status text,detail jsonb,created_at timestamptz);
   create table connect_private.latest_review(client_id uuid,inquiry_id uuid,kind text);
   create table public.communication_consents(id uuid primary key,client_id uuid,contact_id uuid,phone_e164 text,consent_type text,status text,disclosure_version text,consented_at timestamptz,revoked_at timestamptz);
   create table public.communication_messages(client_id uuid,created_at timestamptz,direction text,from_e164 text,to_e164 text,provider_status text);
   create table public.client_communication_settings(client_id uuid,enabled boolean,outbound_enabled boolean);
   create table public.communication_numbers(id uuid primary key,client_id uuid,communication_account_id uuid,messaging_service_id uuid,status text,sms_enabled boolean,is_primary boolean,provider text);
   create table public.communication_accounts(id uuid primary key,client_id uuid,status text,provider text);
   create table public.communication_messaging_services(id uuid primary key,client_id uuid,communication_account_id uuid,status text,provider text,provider_service_sid text);
   create table public.communication_compliance_profiles(id uuid primary key,communication_number_id uuid,client_id uuid,communication_account_id uuid,profile_type text,status text,provider_status text,restriction text,use_case_categories text[]);
   insert into clients values ('${a}','active','full'),('${b}','active','full');
   insert into crm_lite_settings values ('${a}',true,true,true),('${b}',true,true,true);
   insert into portal_users values ('${portal}','${a}','${managerUser}',true,'leads_only'),('${portalB}','${b}','${otherUser}',true,'leads_only');
   insert into connect_pilot_access values ('${portal}','${a}'),('${portalB}','${b}');
   insert into connect_baseline_private.staff_identity_links values ('${manager}','${managerUser}'),('${rep}','${repUser}'),('${other}','${otherUser}');
   insert into connect_baseline_private.auth_identity_space values ('${managerUser}','legacy'),('${repUser}','staff'),('${otherUser}','legacy');
   insert into connect_baseline_private.bhg_staff_pilot values ('${a}',true,'${portal}'),('${b}',true,'${portalB}');
   insert into connect_baseline_private.staff_members values ('${manager}','${a}','${managerUser}',true,'manager','${portal}'),('${rep}','${a}','${repUser}',true,'rep',null),('${other}','${b}','${otherUser}',true,'manager','${portalB}');
   insert into inquiry_sources values ('${source}','${a}',true,'website_form'),('${sourceB}','${b}',true,'website_form');
   insert into client_communication_settings values ('${a}',true,true);
   insert into communication_accounts values ('${account}','${a}','active','twilio');
   insert into communication_messaging_services values ('${service}','${a}','${account}','active','twilio','synthetic');
   insert into communication_numbers values ('${num}','${a}','${account}','${service}','active',true,true,'twilio');
   insert into communication_compliance_profiles values ('${profile}','${num}','${a}','${account}','toll_free_verification','approved','TWILIO_APPROVED',null,array['CUSTOMER_CARE']);
  `);
  await db.exec(`
    create table public.contacts(id uuid primary key,client_id uuid not null,phone_e164 text);
    alter table public.communication_accounts add column provider_account_sid text default 'synthetic-account';
    alter table public.communication_numbers add column phone_number_e164 text default '+18005550123';
    alter table public.communication_numbers add column number_type text default 'toll_free';
    create table public.communication_conversations(id uuid primary key default gen_random_uuid(),client_id uuid,contact_id uuid,communication_number_id uuid,channel text,status text,last_message_at timestamptz,last_message_preview text,last_direction text,unread_count int,unique(client_id,contact_id,communication_number_id,channel));
    alter table public.communication_messages add column id uuid primary key default gen_random_uuid(), add column conversation_id uuid, add column provider text, add column request_id uuid unique, add column provider_message_sid text, add column body text, add column sent_by uuid, add column client_actor_id uuid, add column inquiry_id uuid, add column status_updated_at timestamptz;
    alter table public.communication_messages alter column created_at set default clock_timestamp();
    create function public.communication_caller() returns text language sql stable as $$ select case when current_setting('role',true)='service_role' then 'service' else 'other' end $$;
  `);
  await db.exec(existing);await db.exec(sql);
  await db.exec(await readFile(new URL("../docs/connect-bhg-website-ack-dispatch-candidate.sql",import.meta.url),"utf8"));
  const serviceRole=async()=>{await root();await db.exec("set role service_role")};
  const reserve=(i,c=a)=>scalar("select public.connect_bhg_website_ack_reserve($1,$2)",[c,i.id]);
  await root();await q("insert into connect_baseline_private.website_automation_settings values($1,true,clock_timestamp()-interval '3 hours',array[$2::uuid],$3,'approved-v1','test-v1')",[a,source,num]);
  const old=await lead();await auth(managerUser);await classify(old);await serviceRole();assert.equal((await reserve(old)).reason,"dispatch_disabled_or_unverified");
  await root();await q("insert into connect_baseline_private.website_ack_dispatch_settings values($1,true,clock_timestamp(),array[$2::uuid],'test-v1','Synthetic customer care receipt. Reply STOP to opt out.',clock_timestamp()+interval '1 hour')",[a,source]);
  await t.test("no historical replay, no raw table grants, exact source and service-only",async()=>{await serviceRole();assert.equal((await reserve(old)).reason,"not_fresh_review");await assert.rejects(q("select * from connect_baseline_private.website_ack_dispatch_attempts"),/permission denied/);await auth(managerUser);await assert.rejects(reserve(old),/permission denied/);await root()});
  await t.test("one system-attributed pending row, no duplicate, actual manager classification and consent",async()=>{const l=await lead();await auth(managerUser);assert.equal((await classify(l)).ack_intent,true);await serviceRole();const result=await reserve(l);assert.equal(result.state,"reserved");assert.equal(result.to,l.phone);assert.equal((await reserve(l)).state,"already_reserved");assert.equal((await scalar("select public.connect_bhg_website_ack_fence($1,$2,$3)",[a,l.id,result.message_id])).allowed,true);assert.equal((await scalar("select public.connect_bhg_website_ack_fence($1,$2,$3)",[a,l.id,result.message_id])).allowed,false);await root();const rows=await q("select sent_by,client_actor_id,provider_status,request_id,body from communication_messages where inquiry_id=$1",[l.id]);assert.equal(rows.length,1);assert.equal(rows[0].sent_by,null);assert.equal(rows[0].client_actor_id,null);assert.equal(rows[0].provider_status,"pending");assert.equal(rows[0].request_id,l.receipt);await auth(managerUser);const st=await status(l);assert.equal(st.acknowledgment,"pending");assert.equal(st.followup_state,"scheduled");assert.equal(st.ack_intent,false);await root();await q("update communication_messages set provider_status='delivered' where inquiry_id=$1",[l.id]);await auth(managerUser);assert.equal((await status(l)).acknowledgment,"delivered");assert.equal((await status(l)).followup_state,"scheduled");await root();await q("update communication_messages set provider_status='failed' where inquiry_id=$1",[l.id]);await auth(managerUser);assert.equal((await status(l)).followup_state,"needs_manual_response");await root();});
  await t.test("STOP, reply, missing consent, vendor, test, cross-tenant, closed or sender proof expiry block",async()=>{
   const opts=[await lead(),await lead(),await lead({care:false}),await lead(),await lead({name:"COMPASS TEST ONLY"}),await lead(),await lead()];
   for(let i=0;i<opts.length;i++){await auth(managerUser);await classify(opts[i],i===3?"vendor":i===4?"test":"customer_inquiry");}
   await root();await q("update communication_consents set status='opted_out',revoked_at=clock_timestamp() where id=$1",[opts[0].consent]);
   await q("insert into communication_messages(client_id,created_at,direction,from_e164,provider_status) values($1,clock_timestamp(),'inbound',$2,'received')",[a,opts[1].phone]);
   await q("update inquiries set status='closed' where id=$1",[opts[5].id]);
   await serviceRole();for(const l of opts.slice(0,6))assert.equal((await reserve(l)).state,"held");assert.equal((await reserve(opts[6],b)).state,"held");
   await root();await q("update connect_baseline_private.website_ack_dispatch_settings set sender_verified_until=clock_timestamp()-interval '1 second' where client_id=$1",[a]);await serviceRole();assert.equal((await reserve(opts[6])).reason,"dispatch_disabled_or_unverified");
   await root();assert.equal(await scalar("select count(*)::int from connect_baseline_private.website_ack_dispatch_attempts"),1);
  });
 }finally{await db.close()}
});
