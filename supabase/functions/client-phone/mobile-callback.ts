import type { DB } from "../client-mailbox/handler.ts";
import { voiceProvider, sid } from "./voice-provider.ts";
const done=["completed","no-answer","busy","failed","canceled"];

export async function startMobileCallback(db:DB,base:string,cid:string,uid:string,iid:string,source:string,requestId:string,request:typeof fetch) {
  const reserved=await db.rpc("client_voice_reserve_callback",{p_client:cid,p_actor:uid,p_inquiry:iid,p_source:source,p_request:requestId});
  if(reserved.error) {
    const safe=["forbidden","invalid_request","call_not_found","mobile_callback_not_ready","no_callback_number","callback_in_progress","rate_limited"];
    throw Error(safe.find(x=>reserved.error.message?.includes(x)) || "request_failed");
  }
  const call=reserved.data.call;
  if(!reserved.data.created) return {id:call.id,status:call.status,duplicate:true};
  const url=base+"/functions/v1/client-mobile-callback";
  let attempted=false;
  try {
    const provider=await voiceProvider(db,call.callback_account_sid,request);
    attempted=true;
    const remote=await provider.call("/Calls.json","POST",{
      To:call.callback_mobile_number,From:call.from_number,
      Url:`${url}/answer?call=${call.id}`,Method:"POST",Timeout:"30",TimeLimit:"3660",
      StatusCallback:`${url}/mobile-status?call=${call.id}`,StatusCallbackMethod:"POST",StatusCallbackEvent:"completed",
    });
    if(!sid(remote.sid,"CA")) throw Error("provider_uncertain");
    const saved=await db.from("client_voice_calls").update({provider_sid:remote.sid,updated_at:new Date().toISOString()})
      .eq("id",call.id).eq("client_id",cid).is("provider_sid",null);
    if(saved.error) throw Error("provider_uncertain");
    return {id:call.id,status:"calling-mobile",duplicate:false};
  } catch(e) {
    const refused=!attempted || (e instanceof Error && /^provider_4\d\d$/.test(e.message) && e.message!=="provider_429");
    // Never blindly repeat a paid call after a timeout. A signed callback can
    // still claim this reservation when Twilio accepted an uncertain request.
    await db.from("client_voice_calls").update({status:refused?"failed":"callback-uncertain",callback_phase:refused?"finished":"uncertain",updated_at:new Date().toISOString()})
      .eq("id",call.id).eq("callback_phase","starting").is("provider_sid",null);
    return {id:call.id,status:refused?"failed":"callback-uncertain",duplicate:false};
  }
}

export async function refreshMobileCallbacks(db:DB,cid:string,iid:string,request:typeof fetch) {
  const found=await db.from("client_voice_calls").select("*").eq("client_id",cid).eq("inquiry_id",iid)
    .in("callback_phase",["starting","waiting","dialing","connected","uncertain"]).limit(5);
  if(found.error) throw Error("database_unavailable");
  let checked=0,unavailable=0;
  await Promise.all((found.data||[]).map(async (call:DB)=>{
    try {
      if(!sid(call.provider_sid,"CA")) {unavailable++;return;}
      const provider=await voiceProvider(db,call.callback_account_sid,request);
      const remote=await provider.call(`/Calls/${call.provider_sid}.json`);
      if(remote.account_sid!==call.callback_account_sid || remote.sid!==call.provider_sid || remote.to!==call.callback_mobile_number || remote.from!==call.from_number) throw Error("identity");
      let state:string|undefined,phase:string|undefined,duration:number|null=null;
      if(["dialing","connected"].includes(call.callback_phase)) {
        const children=await provider.call(`/Calls.json?ParentCallSid=${call.provider_sid}&PageSize=2`);
        if(children.next_page_uri || children.calls?.length!==1) {unavailable++;return;}
        const child=children.calls[0];
        if(!sid(child.sid,"CA") || child.direction!=="outbound-dial" ||
          child.account_sid!==call.callback_account_sid || child.parent_call_sid!==call.provider_sid || child.to!==call.to_number || child.from!==call.from_number || (call.callback_child_sid && child.sid!==call.callback_child_sid)) throw Error("identity");
        if(done.includes(child.status)){state=child.status;phase="finished";duration=child.duration==null || child.duration==="" ? null : Number(child.duration);}
        else if(child.status==="in-progress"){state="in-progress";phase="connected";}
      } else if(done.includes(remote.status)) {
        state=remote.status==="completed"?"callback-canceled":`mobile-${remote.status}`;phase="finished";
      }
      if(state) {
        const saved=await db.from("client_voice_calls").update({status:state,callback_phase:phase,duration:Number.isInteger(duration)&&Number(duration)>=0?duration:null,updated_at:new Date().toISOString()})
          .eq("id",call.id).eq("client_id",cid).eq("callback_phase",call.callback_phase).eq("status",call.status);
        if(saved.error)throw Error("database");
      }
      checked++;
    } catch {unavailable++;}
  }));
  return {checked,unavailable};
}
