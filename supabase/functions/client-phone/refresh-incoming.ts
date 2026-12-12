import type { DB } from "../client-mailbox/handler.ts";
import { voiceProvider, sid } from "./voice-provider.ts";

// Reconcile only this authorized lead's unfinished cellular calls. The
// forwarded leg determines the outcome; the parent can complete even when
// nobody answers. Never infer completion from age or disconnect a call.
export async function refreshIncoming(db: DB, clientId: string, inquiryId: string, request: typeof fetch) {
  const rows = await db.from("client_voice_calls").select("id,provider_sid,status,to_number")
    .eq("client_id",clientId).eq("inquiry_id",inquiryId).eq("direction","inbound")
    .in("status",["queued","ringing","in-progress"]).order("created_at",{ascending:false}).limit(5);
  if(rows.error) throw Error("database_unavailable");
  if(!rows.data?.length) return {checked:0,unavailable:0};
  try {
    const account = await db.from("communication_accounts").select("provider_account_sid")
      .eq("client_id",clientId).eq("provider","twilio").eq("status","active").maybeSingle();
    const settings = await db.from("client_voice_settings").select("forward_number")
      .eq("client_id",clientId).maybeSingle();
    if(account.error || settings.error || !account.data || !settings.data?.forward_number) throw Error("not_configured");
    const accountSid=account.data.provider_account_sid;
    const provider=await voiceProvider(db,accountSid,request);
    const results=await Promise.all(rows.data.map(async (call: DB) => {
      try {
        if(!sid(call.provider_sid,"CA")) return false;
        const remote=await provider.call(`/Calls.json?ParentCallSid=${call.provider_sid}&PageSize=2`);
        if(remote.next_page_uri || remote.calls?.length!==1) return false;
        const child=remote.calls[0];
        if(child.account_sid!==accountSid || child.parent_call_sid!==call.provider_sid ||
          child.to!==settings.data.forward_number || child.direction!=="outbound-dial" || !sid(child.sid,"CA")) return false;
        if(!["ringing","in-progress","completed","busy","failed","no-answer","canceled"].includes(child.status)) return false;
        // A delayed provider read must not regress an answered or finished call.
        if(call.status==="in-progress" && child.status==="ringing") return false;
        const done=["completed","busy","failed","no-answer","canceled"].includes(child.status);
        const duration=Number(child.duration);
        const saved=await db.from("client_voice_calls").update({status:child.status,
          duration:done && child.duration!=null && Number.isInteger(duration) && duration>=0?duration:null,
          updated_at:new Date().toISOString()})
          .eq("id",call.id).eq("client_id",clientId).eq("inquiry_id",inquiryId).eq("status",call.status);
        if(saved.error) throw Error("database_unavailable");
        return true;
      } catch { return false; }
    }));
    return {checked:results.filter(Boolean).length,unavailable:results.filter(x=>!x).length};
  } catch { return {checked:0,unavailable:rows.data.length}; }
}
