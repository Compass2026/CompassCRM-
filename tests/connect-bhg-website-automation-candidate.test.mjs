import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
const uuid=()=>crypto.randomUUID();
const sql=await readFile(new URL("../docs/connect-bhg-website-automation-candidate.sql",import.meta.url),"utf8");
const existing=await readFile(new URL("./fixtures/bhg-automation-existing-contract.sql",import.meta.url),"utf8");
test("isolated website automation rehearsal: receipt, role, consent, repeat and stop",async t=>{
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
  await db.exec(existing);
  await db.exec(sql);
  await t.test("default off and isolated private tables",async()=>{
   const l=await lead();await auth(managerUser);
   await assert.rejects(classify(l),/website_automation_disabled/);assert.equal((await status(l)).state,"disabled");assert.equal((await queue()).state,"disabled");
   await assert.rejects(q("select * from connect_baseline_private.website_automation_reviews"),/permission denied/);
   await root();
   assert.equal(await scalar("select count(*)::int from connect_baseline_private.website_automation_reviews"),0);
  });
  await q("insert into connect_baseline_private.website_automation_settings values($1,true,clock_timestamp()-interval '3 hours',array[$2::uuid],$3,'approved-v1','test-v1')",[a,source,num]);
  await t.test("one actual assignment and single 60-minute internal action; inert consented intent",async()=>{
   const l=await lead();await auth(managerUser);
   assert.deepEqual(await status(l),{state:"not_classified",receipt_id:l.receipt});
   assert.ok((await queue()).rows.some(x=>x.inquiry_id===l.id&&x.review.state==="not_classified"));
   const r=await classify(l);assert.equal(r.ack_intent,true);assert.equal(r.acknowledgment,"not_sent");
   assert.ok((await queue()).rows.some(x=>x.inquiry_id===l.id&&x.review.followup_state==="scheduled"));
   const same=await classify(l);assert.equal(same.duplicate,true);assert.equal(same.due_at,r.due_at);
   await assert.rejects(classify(l,"vendor"),/classification_already_recorded/);
   await assert.rejects(classify(l,"customer_inquiry",a,l.receipt,uuid()),/classification_already_recorded/);
   await root();assert.equal(await scalar("select count(*)::int from connect_baseline_private.lead_assignments where inquiry_id=$1",[l.id]),1);
   assert.equal(await scalar("select extract(epoch from followup_due_at-receipt_at)::int from connect_baseline_private.website_automation_reviews where inquiry_id=$1",[l.id]),3600);
   assert.equal(await scalar("select count(*)::int from communication_messages"),0);
  });
  await t.test("other tenant, rep, wrong receipt and stale receipts",async()=>{
   const l=await lead();const x=await lead({client:b,src:sourceB});const old=await lead({age:25});const wrong=await lead({actor:"system"});const ambiguous=await lead();
   await q("insert into inquiry_events values($1,$2,$3,'received','website','new','{}',clock_timestamp())",[uuid(),a,ambiguous.id]);
   await auth(repUser);await assert.rejects(classify(l),/website_automation_unavailable/);await assert.rejects(queue(),/website_automation_unavailable/);
   await auth(otherUser);await assert.rejects(classify(l),/website_automation_unavailable/);
   await auth(managerUser);await assert.rejects(classify(x),/website_automation_unavailable/);
   await assert.rejects(status(x),/website_automation_unavailable/);
   await assert.rejects(classify(l,"customer_inquiry",a,x.receipt),/receipt_not_eligible/);
   await assert.rejects(classify(old),/receipt_not_eligible/);await assert.rejects(classify(wrong),/receipt_not_eligible/);
   assert.equal((await status(ambiguous)).state,"not_eligible");await assert.rejects(classify(ambiguous),/receipt_not_eligible/);
  });
  await t.test("vendor test spam and independently marked test or linked do not assign",async()=>{
   for(const c of ["vendor","test","spam"]){const l=await lead();await auth(managerUser);const r=await classify(l,c);assert.equal(r.due_at,null);assert.equal(r.ack_intent,false);}
   const marked=await lead({name:"Compass TEST ONLY"});const linked=await lead();
   await q("insert into connect_private.latest_review values($1,$2,'linked')",[a,linked.id]);
   await auth(managerUser);await assert.rejects(classify(marked),/buyer_classification_held/);await assert.rejects(classify(linked),/buyer_classification_held/);
  });
  await t.test("unchecked or missing disclosure cannot generate intent; no retries",async()=>{
   const l=await lead({category:"not_granted"});const none=await lead({care:false});const wrong=await lead({consentVersion:"other"});
   for(const x of [l,none,wrong]){await auth(managerUser);const r=await classify(x);assert.equal(r.ack_intent,false);assert.equal(r.ack_reason,"no_exact_form_care_consent");assert.ok(r.due_at);}
  });
  await t.test("STOP and actual reply halt prior intent and action, no sending",async()=>{
   const l=await lead();const x=await lead();await auth(managerUser);assert.equal((await classify(l)).ack_intent,true);await classify(x);
   await root();await q("update communication_consents set status='opted_out',revoked_at=clock_timestamp() where id=$1",[l.consent]);
   await q("insert into communication_messages values($1,clock_timestamp(),'inbound',$2,null,'received')",[a,x.phone]);
   await auth(managerUser);
   for(const i of [l,x]){const st=await status(i);assert.equal(st.followup_state,"held");assert.equal(st.ack_intent,false);}
  });
  await t.test("already opted out, replied or closed cannot be classified as fresh action",async()=>{
   const l=await lead();const x=await lead();const closed=await lead({state:"closed"});
   await q("update communication_consents set status='opted_out',revoked_at=clock_timestamp() where id=$1",[l.consent]);
   await q("insert into communication_messages values($1,clock_timestamp(),'inbound',$2,null,'received')",[a,x.phone]);
   await auth(managerUser);
   await assert.rejects(classify(l),/opt_out_review_manually/);await assert.rejects(classify(x),/already_replied/);await assert.rejects(classify(closed),/buyer_classification_held/);
  });
  await t.test("failed provider attempt inhibits new intent, exact sender must be linked",async()=>{
   const l=await lead();await q("insert into communication_messages values($1,clock_timestamp(),'outbound',null,$2,'failed')",[a,l.phone]);
   await auth(managerUser);assert.equal((await classify(l)).ack_reason,"outbound_attempt_failed");assert.equal((await status(l)).followup_state,"needs_manual_response");
   const x=await lead();await q("update communication_compliance_profiles set communication_number_id=null where id=$1",[profile]);
   await auth(managerUser);assert.equal((await classify(x)).ack_reason,"sender_not_ready");
   await root();await q("update communication_compliance_profiles set communication_number_id=$1 where id=$2",[num,profile]);
   await auth(managerUser);assert.equal((await status(x)).ack_intent,false);assert.equal((await status(x)).ack_reason,"sender_not_ready");
  });
  await t.test("manual assignment remains canonical; reassignment holds old action",async()=>{
   const l=await lead();await q("insert into connect_baseline_private.lead_assignments values($1,$2,1,$3,0,$4,$5)",[l.id,a,uuid(),rep,manager]);
   await auth(managerUser);await classify(l);assert.equal((await status(l)).owner_id,rep);
   await root();assert.equal(await scalar("select count(*)::int from connect_baseline_private.lead_assignments where inquiry_id=$1",[l.id]),1);
   await q("insert into connect_baseline_private.lead_assignments values($1,$2,2,$3,1,$4,$5)",[l.id,a,uuid(),manager,manager]);
   await auth(managerUser);assert.equal((await status(l)).followup_state,"held");assert.equal((await status(l)).ack_intent,false);
  });
  await t.test("inactive assigned rep holds follow-up and acknowledgment without reassignment",async()=>{
   const l=await lead();await q("insert into connect_baseline_private.lead_assignments values($1,$2,1,$3,0,$4,$5)",[l.id,a,uuid(),rep,manager]);
   await auth(managerUser);await classify(l);await root();
   await q("update connect_baseline_private.staff_members set active=false where id=$1",[rep]);
   await auth(managerUser);const st=await status(l);assert.equal(st.followup_state,"held");assert.equal(st.ack_reason,"assignee_inactive");assert.equal(st.ack_intent,false);
   await root();assert.equal(await scalar("select count(*)::int from connect_baseline_private.lead_assignments where inquiry_id=$1",[l.id]),1);
   await q("update connect_baseline_private.staff_members set active=true where id=$1",[rep]);
  });
  await t.test("repeat contact, disable and close hold where applicable",async()=>{
   const l=await lead();const c=await lead({contact:l.contact,phone:l.phone,care:false});
   await auth(managerUser);assert.equal((await classify(l)).ack_reason,"repeat_contact_review");
   const fresh=await lead();await auth(managerUser);await classify(fresh);
   await root();await q("update inquiries set status='closed' where id=$1",[fresh.id]);
   await auth(managerUser);assert.equal((await status(fresh)).followup_state,"held");
   await root();await q("update inquiry_sources set enabled=false where id=$1",[source]);
   await auth(managerUser);assert.equal((await status(l)).followup_state,"held");assert.equal((await status(l)).ack_intent,false);
   await root();await q("update inquiry_sources set enabled=true where id=$1",[source]);
   await q("update connect_baseline_private.website_automation_settings set enabled=false where client_id=$1",[a]);
   await auth(managerUser);assert.equal((await status(l)).followup_state,"held");await assert.rejects(classify(c),/website_automation_disabled/);
  });
 }finally{await db.close()}
});
