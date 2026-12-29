import assert from "node:assert/strict";

// Disposable sandbox fixtures only, no actual customer/service identifiers.
const A="00000000-0000-4000-b011-000000000001", B="00000000-0000-4000-b011-000000000002";
const account="AC"+"1".repeat(32), service="MG"+"2".repeat(32);
const providerSid="SM"+"3".repeat(32);
export async function verifyServiceSmsInbox({team,other,managerPage,browser,port,sql}) {
  sql(`insert into connect_service_sms_private.bindings(id,tenant,account_sid,service_sid,number,inbound_url,status_url,inbound_enabled)
   values('${A}','compass-agency','${account}','${service}','+12025550110','https://example.invalid/inbound','https://example.invalid/status',true),
    ('${B}','foreign-synthetic','AC'||repeat('4',32),'MG'||repeat('5',32),'+12025550111','https://example.invalid/inbound','https://example.invalid/status',true)`);
  sql(`select public.connect_service_sms_rehearsal_inbound(jsonb_build_object('bindingId','${A}','tenant','compass-agency','accountSid','${account}',
   'serviceSid','${service}','sid','SM'||repeat('6',32),'from','+12025550120','to','+12025550110','body','Synthetic reschedule request',
   'keyword',null,'keywordConfirmed',false))`);
  sql(`select public.connect_service_sms_rehearsal_inbound(jsonb_build_object('bindingId','${A}','tenant','compass-agency','accountSid','${account}',
   'serviceSid','${service}','sid','SM'||repeat('7',32),'from','+12025550120','to','+12025550110','body','START',
   'keyword','START','keywordConfirmed',true))`);
  sql(`select public.connect_service_sms_rehearsal_inbound(jsonb_build_object('bindingId','${B}','tenant','foreign-synthetic','accountSid','AC'||repeat('4',32),
   'serviceSid','MG'||repeat('5',32),'sid','SM'||repeat('8',32),'from','+12025550120','to','+12025550111','body','Foreign synthetic message',
   'keyword',null,'keywordConfirmed',false))`);
  // The fixture emulates previously verified written consent and manual
  // approval solely to render persisted uncertain and delivered test states.
  sql(`insert into connect_service_sms_private.written_evidence(id,binding_id,tenant,phone,actor_id,written_at,evidence_ref)
   select '00000000-0000-4000-d011-000000000001','${A}','compass-agency','+12025550120',id,now(),'synthetic evidence'
   from public.team_members where auth_user_id='00000000-0000-4000-a000-000000000001'`);
  sql(`insert into connect_service_sms_private.intents(id,binding_id,tenant,phone,body,actor_id,written_id,attempt_state,provider_sid)
   select '00000000-0000-4000-c011-000000000001'::uuid,'${A}'::uuid,'compass-agency','+12025550120','Synthetic approved reply',id,
     '00000000-0000-4000-d011-000000000001'::uuid,'uncertain',null
   from public.team_members where auth_user_id='00000000-0000-4000-a000-000000000001'
   union all select '00000000-0000-4000-c011-000000000002'::uuid,'${A}'::uuid,'compass-agency','+12025550120','Synthetic separately approved reply',id,
     '00000000-0000-4000-d011-000000000001'::uuid,'accepted','${providerSid}'
   from public.team_members where auth_user_id='00000000-0000-4000-a000-000000000001'`);
  sql(`select public.connect_service_sms_rehearsal_receipt(jsonb_build_object('bindingId','${A}','tenant','compass-agency','accountSid','${account}',
   'serviceSid','${service}','sid','${providerSid}','from','+12025550110','to','+12025550120','status','delivered','errorCode',null))`);
  const root=`http://localhost:${port}/connect-service-sms`;
  const path=`${root}/${A}`;
  await team.goto(path,{waitUntil:"networkidle"});
  await team.getByRole("heading",{name:"Internal service inbox"}).waitFor();
  await team.getByText("Sending off",{exact:true}).waitFor();
  await team.getByText("Synthetic reschedule request",{exact:true}).waitFor();
  await team.getByText("START · transport only",{exact:true}).waitFor();
  await team.getByText("Delivery: delivered",{exact:true}).waitFor();
  await team.getByText("Provider acceptance not confirmed. Do not retry.",{exact:true}).waitFor();
  assert.equal(await team.getByText("Foreign synthetic message",{exact:true}).count(),0);
  assert.equal(await team.getByRole("button",{name:/send/i}).count(),0);
  const viewport=team.viewportSize();
  await team.setViewportSize({width:390,height:844});
  assert.equal(await team.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await team.reload({waitUntil:"networkidle"});
  await team.getByText("Synthetic reschedule request",{exact:true}).waitFor();
  if(viewport)await team.setViewportSize(viewport);
  const foreign=await team.goto(`${root}/${B}`,{waitUntil:"networkidle"});
  assert.equal(foreign.status(),404,"agency admin cannot read the synthetic foreign binding");
  for(const unauthorized of [other,managerPage]){
    const denied=await unauthorized.goto(path,{waitUntil:"networkidle"});
    assert.equal(denied.status(),404,"denied inbox read does not redirect or sign out a staff/portal session");
    assert.equal(await unauthorized.getByText("Synthetic reschedule request",{exact:true}).count(),0);
  }
  const anon=await browser.newPage();
  try{await anon.goto(path,{waitUntil:"networkidle"});assert.equal(await anon.getByRole("heading",{name:"Internal service inbox"}).count(),0);}finally{await anon.close();}
  assert.equal(sql(`select count(*) from connect_service_sms_private.bindings where send_enabled`),"0");
}
