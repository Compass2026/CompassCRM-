import { spokenPrompt, customerDecision } from "./recording-permission.ts";
import type { DB } from "../client-mailbox/handler.ts";
import { sid, voiceProvider, xmlEscape as esc } from "./voice-provider.ts";

type Params = Record<string,string>;
export const mobileEnabled = (settings:DB) => settings?.enabled === true &&
  settings.recording_enabled === true && settings.mobile_recording_enabled === true;

const sayNo = "<Say>Continuing without recording.</Say>";
const xml = (body:string) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`,
  {headers:{"Content-Type":"text/xml","Cache-Control":"no-store"}});

export function askPermission(action:string, label="") {
  const intro=label ? esc(label)+" business call. " : "";
  return `<Gather input="dtmf" numDigits="1" timeout="6" actionOnEmptyResult="true" action="${esc(action)}" method="POST"><Say>${intro}Press 1 to agree to recording and transcription of this call, or press 2 to continue without recording.</Say></Gather>`;
}

// Invoked only after the route has authenticated the subaccount signature.
// Both parties choose independently. Never record while ringing, screening or
// waiting for a digit. No destination or provider URL comes from the request.
export async function mobileScreen(db:DB, base:string, path:string, p:Params, call:DB,
  settings:DB, request:typeof fetch, signedUrl?:URL):Promise<Response> {
  const inbound=call.direction==="inbound";
  const target=inbound ? settings?.forward_number : call.to_number;
  const forbidden=()=>new Response("Wrong call",{status:403});
  if(!sid(call.provider_sid,"CA") || p.CallSid===call.provider_sid || p.To!==target ||
     (p.ParentCallSid && p.ParentCallSid!==call.provider_sid) ||
     (!inbound && (call.callback_account_sid!==p.AccountSid || !call.callback_request_id ||
       call.callback_mobile_number!==settings?.forward_number ||
       (call.callback_child_sid && call.callback_child_sid!==p.CallSid)))) return forbidden();
  if(call.recording_consent==="accepted")return xml("");
  if(!call.mobile_first_consent_at || !call.recording_requested ||
    call.recording_consent!=="pending" || !mobileEnabled(settings) ||
    (!inbound && !settings.mobile_callback_enabled) ||
    call.callback_phase==="finished" || ["completed","busy","failed","no-answer","canceled"].includes(call.status))
    return xml(sayNo);
  if(path==="/screen") {
    let label="";
    if(inbound) {
      const r=await db.from("crm_lite_settings").select("display_name").eq("client_id",call.client_id).maybeSingle();
      label=r.data?.display_name || "Incoming";
    }
    const action=base+"/screen-result?call="+call.id;
    if(!inbound && settings.spoken_permission_enabled===true)return xml(spokenPrompt(action));
    return xml(askPermission(action,label));
  }
  // A timeout, refusal or identity lookup failure never authorizes a recording.
  let provider:Awaited<ReturnType<typeof voiceProvider>>|undefined;
  // On a forward, the second party is the operator. Retain the operator keypad.
  const decision=inbound ? {accepted:p.Digits==="1",audit:{}} :
    customerDecision(settings.spoken_permission_enabled===true,signedUrl??new URL(base),p);
  if(decision.accepted) {
    try {
      const bounded:typeof fetch=(url,options)=>request(url,{...options,signal:AbortSignal.timeout(4000)});
      provider=await voiceProvider(db,p.AccountSid,bounded);
      const child=await provider.call("/Calls/"+p.CallSid+".json");
      if(child.account_sid!==p.AccountSid || child.sid!==p.CallSid || child.direction!=="outbound-dial" ||
        child.to!==target || child.parent_call_sid!==call.provider_sid) return forbidden();
    } catch {return xml(sayNo);}
  }
  const accepted=decision.accepted && !!provider;
  const claimed=await db.from("client_voice_calls").update({
    ...decision.audit,recording_consent:accepted?"accepted":"declined",consent_at:new Date().toISOString(),
    consent_child_sid:p.CallSid,
  }).eq("client_id",call.client_id).eq("id",call.id).eq("provider_sid",call.provider_sid)
    .eq("recording_consent","pending").eq("recording_requested",true)
    .eq("mobile_first_consent_at",call.mobile_first_consent_at).select("id");
  if(claimed.error) return xml(sayNo);
  if(claimed.data?.length!==1) return xml("");
  if(!accepted || !provider) return xml(sayNo);
  const callback=base.slice(0,base.lastIndexOf("/"))+"/client-voice-webhook/recording?call="+call.id;
  try {
    // Exactly one start attempt. An ambiguous response must not trigger a retry.
    const created=await provider.call("/Calls/"+p.CallSid+"/Recordings.json","POST",{
      RecordingChannels:"dual",RecordingTrack:"both",RecordingStatusCallback:callback,
      RecordingStatusCallbackMethod:"POST",RecordingStatusCallbackEvent:"completed",
    });
    if(!sid(created.sid,"RE")) throw Error("unconfirmed");
  } catch {
    return xml("<Say>Recording status is uncertain. Please hang up if you do not wish to continue.</Say>");
  }
  await db.from("client_voice_calls").update({recording_started:true})
    .eq("client_id",call.client_id).eq("id",call.id).eq("consent_child_sid",p.CallSid);
  return xml("<Say>Recording has started.</Say>");
}
