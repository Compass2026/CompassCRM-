import { mobileEnabled, mobileScreen } from "../client-phone/mobile-recording.ts";
import type { DB } from "../client-mailbox/handler.ts";
import { uuid } from "../client-mailbox/mail.ts";
import { sid, xmlEscape as esc } from "../client-phone/voice-provider.ts";
const terminal=["completed","no-answer","busy","failed","canceled"];
const xml=(body="")=>new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`,{headers:{"Content-Type":"text/xml","Cache-Control":"no-store"}});
export function createMobileCallback(db:DB,base:string,validate:(token:string,signature:string,url:string,p:Record<string,string>)=>boolean,request:typeof fetch=fetch) {
  async function one(table:string,filters:Record<string,unknown>){let q=db.from(table).select("*");for(const[k,v]of Object.entries(filters))q=q.eq(k,v);const r=await q.maybeSingle();if(r.error)throw Error("database");return r.data;}
  return async(req:Request)=>{
    if(req.method!=="POST")return new Response("Method not allowed",{status:405});
    const url=new URL(req.url),path=url.pathname.split("/client-mobile-callback")[1],id=url.searchParams.get("call");
    if(!["/answer","/accept","/screen","/screen-result","/mobile-status","/customer-status","/finished"].includes(path)||!uuid(id))return new Response("Not found",{status:404});
    const raw=await req.text();if(raw.length>20000)return new Response("Too large",{status:413});
    const p=Object.fromEntries(new URLSearchParams(raw));
    if(!sid(p.AccountSid,"AC")||!sid(p.CallSid,"CA"))return new Response("Invalid call",{status:400});
    try {
      let call=await one("client_voice_calls",{id,callback_account_sid:p.AccountSid,direction:"outbound"});
      if(!call?.callback_request_id)return new Response("Not found",{status:404});
      const creds=await db.rpc("communication_subaccount_secrets",{p_account_sid:p.AccountSid});
      if(creds.error||!creds.data?.auth_token||!validate(creds.data.auth_token,req.headers.get("x-twilio-signature")||"",base+path+url.search,p))return new Response("Forbidden",{status:403});
      if(path==="/screen" || path==="/screen-result") {
        if(!["dialing","connected"].includes(call.callback_phase))return xml();
        const settings=await one("client_voice_settings",{client_id:call.client_id});
        return await mobileScreen(db,base,path,p,call,settings,request,url);
      }
      const child=path==="/customer-status";
      if(child) {
        if(p.ParentCallSid!==call.provider_sid||p.To!==call.to_number||p.From!==call.from_number||
          (call.callback_child_sid&&call.callback_child_sid!==p.CallSid))return new Response("Wrong call",{status:403});
      } else {
        if(p.To!==call.callback_mobile_number||p.From!==call.from_number||(call.provider_sid&&call.provider_sid!==p.CallSid))return new Response("Wrong call",{status:403});
        if(!call.provider_sid){
          const bound=await db.from("client_voice_calls").update({provider_sid:p.CallSid}).eq("id",id).is("provider_sid",null).select("*").maybeSingle();
          if(bound.error)throw Error("database");
          call=bound.data||await one("client_voice_calls",{id});
          if(call.provider_sid!==p.CallSid)return new Response("Wrong call",{status:403});
        }
      }
      async function move(patch:Record<string,unknown>){
        const r=await db.from("client_voice_calls").update({...patch,updated_at:new Date().toISOString()})
          .eq("id",call.id).eq("client_id",call.client_id).eq("callback_phase",call.callback_phase).eq("status",call.status).select("*").maybeSingle();
        if(r.error)throw Error("database");return r.data;
      }
      if(call.callback_phase==="finished")return xml(child||path==="/mobile-status"?"":"<Hangup/>");
      if(path==="/answer"||path==="/accept") {
        const [settings,client,crm,team,portal]=await Promise.all([
          one("client_voice_settings",{client_id:call.client_id}),one("clients",{id:call.client_id}),one("crm_lite_settings",{client_id:call.client_id}),
          one("team_members",{auth_user_id:call.actor_id}),one("portal_users",{client_id:call.client_id,auth_user_id:call.actor_id,is_active:true}),
        ]);
        if(!settings?.enabled||!settings.mobile_callback_enabled||!client||["paused","offboarded"].includes(client.status)||!crm?.enabled||
          (!team&&(!portal||!crm.portal_enabled))||settings.forward_number!==call.callback_mobile_number||Date.parse(call.expires_at)<Date.now()) {
          await move({status:"callback-canceled",callback_phase:"finished"});return xml("<Say>This callback is no longer available.</Say><Hangup/>");
        }
        if(path==="/answer") {
          if(!["starting","uncertain","waiting"].includes(call.callback_phase))return xml("<Hangup/>");
          if(!await move({callback_phase:"waiting",status:"waiting-for-mobile-confirmation",
            ...(mobileEnabled(settings)?{recording_requested:true,recording_consent:"pending"}:{})}))return xml("<Hangup/>");
          const digits=call.to_number.replace(/\D/g,"").split("").join(" ");
          if(mobileEnabled(settings)) return xml(`<Gather input="dtmf" numDigits="1" timeout="12" actionOnEmptyResult="true" action="${esc(base+"/accept?call="+id)}" method="POST"><Say>Business callback to ${esc(digits)}. Press 1 to call and agree to recording and transcription if the customer agrees. Press 3 to call without recording. Press 2 to cancel.</Say></Gather><Hangup/>`);
          return xml(`<Gather input="dtmf" numDigits="1" timeout="12" actionOnEmptyResult="true" action="${esc(base+"/accept?call="+id)}" method="POST"><Say>Business callback. Press 1 to call ${esc(digits)} using your business number. Press any other key to cancel.</Say></Gather><Hangup/>`);
        }
        if(call.callback_phase!=="waiting")return xml("<Hangup/>");
        const offered=call.recording_requested && call.recording_consent==="pending";
        if(p.Digits!=="1"&&!(offered&&p.Digits==="3")){await move({callback_phase:"finished",status:"callback-canceled"});return xml("<Say>Callback canceled.</Say><Hangup/>");}
        const ask=offered && mobileEnabled(settings) && p.Digits==="1";
        const choice=ask?{mobile_first_consent_at:new Date().toISOString()}:
          offered?{recording_consent:"declined",consent_at:new Date().toISOString()}:{};
        if(!await move({callback_phase:"dialing",status:"calling-customer",...choice}))return xml("<Hangup/>");
        const limit=Math.max(60,Math.min(3600,Number(settings.max_call_seconds)||3600));
        return xml(`<Say>Connecting your call.</Say><Dial callerId="${esc(call.from_number)}" timeout="30" timeLimit="${limit}" answerOnBridge="true" action="${esc(base+"/finished?call="+id)}" method="POST"><Number${ask?` url="${esc(base+"/screen?call="+id)}" method="POST"`:""} statusCallback="${esc(base+"/customer-status?call="+id)}" statusCallbackMethod="POST" statusCallbackEvent="initiated ringing answered completed">${esc(call.to_number)}</Number></Dial><Hangup/>`);
      }
      if(path==="/mobile-status") {
        if(!terminal.includes(p.CallStatus))return new Response("Invalid status",{status:400});
        if(["dialing","connected"].includes(call.callback_phase))await move({callback_mobile_status:p.CallStatus});
        else await move({callback_mobile_status:p.CallStatus,callback_phase:"finished",status:p.CallStatus==="completed"?"callback-canceled":`mobile-${p.CallStatus}`});
        return xml();
      }
      const state=child?p.CallStatus:p.DialCallStatus;
      if(![...terminal,"queued","ringing","in-progress"].includes(state))return new Response("Invalid status",{status:400});
      if(!["dialing","connected"].includes(call.callback_phase))return new Response("Wrong phase",{status:409});
      if(!child && call.callback_child_sid && p.DialCallSid!==call.callback_child_sid)return new Response("Wrong child",{status:403});
      if(state==="queued" || (state==="ringing"&&call.callback_phase==="connected"))return xml();
      const duration=Number(child?p.CallDuration:p.DialCallDuration),finished=terminal.includes(state);
      const childSid=child?p.CallSid:p.DialCallSid;
      await move({callback_phase:finished?"finished":state==="in-progress"?"connected":"dialing",
        status:state==="ringing"?"calling-customer":state,
        ...(sid(childSid,"CA")?{callback_child_sid:childSid}:{}),
        duration:finished&&Number.isInteger(duration)&&duration>=0?duration:null});
      return xml(path==="/finished"?"<Hangup/>":"");
    } catch{return new Response("Retry later",{status:503});}
  };
}
