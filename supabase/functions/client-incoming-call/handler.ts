// Separate from browser calling: preserves the existing cellular forwarding
// and optional spoken screening message without enabling call recording.
type DB = any; // Supabase query builders are injected for handler tests.
const sid = (s: string, prefix: string) => new RegExp(`^${prefix}[0-9a-fA-F]{32}$`).test(s || "");
const e164 = (s: string) => /^\+[1-9][0-9]{7,14}$/.test(s || "");
const esc = (s: string) => s.replace(/[<>&"']/g, c => ({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"})[c]!);
const xml = (body = "") => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`,
  {headers:{"Content-Type":"text/xml","Cache-Control":"no-store"}});
const terminal = ["completed","busy","failed","no-answer","canceled"];

export function createIncomingCall(db: DB, base: string,
  validate: (token:string,signature:string,url:string,params:Record<string,string>)=>boolean) {
  async function one(table:string,filters:Record<string,string>) {
    let q=db.from(table).select("*");
    for(const [key,value] of Object.entries(filters)) q=q.eq(key,value);
    const r=await q.maybeSingle(); if(r.error) throw Error("database"); return r.data;
  }
  return async (req:Request) => {
    if(req.method!=="POST") return new Response("Method not allowed",{status:405});
    const raw=await req.text(); if(raw.length>20000) return new Response("Too large",{status:413});
    const url=new URL(req.url), path=url.pathname.split("/client-incoming-call")[1];
    if(!["/incoming","/finished","/status"].includes(path)) return new Response("Not found",{status:404});
    const p=Object.fromEntries(new URLSearchParams(raw));
    if(!sid(p.AccountSid,"AC")||!sid(p.CallSid,"CA")) return new Response("Invalid call",{status:400});
    try {
      const account=await one("communication_accounts",{provider_account_sid:p.AccountSid,provider:"twilio",status:"active"});
      if(!account) return new Response("Forbidden",{status:403});
      const creds=await db.rpc("communication_subaccount_secrets",{p_account_sid:p.AccountSid});
      if(creds.error||!creds.data?.auth_token||!validate(creds.data.auth_token,req.headers.get("x-twilio-signature")||"",base+path+url.search,p))
        return new Response("Forbidden",{status:403});
      const settings=await one("client_voice_settings",{client_id:account.client_id});
      if(path==="/incoming") {
        if(!settings?.enabled||!e164(settings.forward_number)||settings.forward_number===p.To)
          return new Response("Forwarding unavailable",{status:503});
        if(settings.forward_screen_url && !/^https:\/\/handler\.twilio\.com\/twiml\/EH[0-9a-fA-F]{32}$/.test(settings.forward_screen_url))
          return new Response("Invalid configuration",{status:503});
        const saved=await db.rpc("client_voice_record_incoming",{p_account:p.AccountSid,p_sid:p.CallSid,p_from:p.From,p_to:p.To});
        if(saved.error||!saved.data?.id) throw Error("call_not_saved");
        if(terminal.includes(saved.data.status)) return xml("<Hangup/>");
        const callerId=settings.forward_business_id||!e164(p.From)?p.To:p.From;
        // Same 30 second default and screening URL as the prior TwiML Bin.
        return xml(`<Dial callerId="${esc(callerId)}" answerOnBridge="true" timeout="30" action="${esc(base+"/finished")}" method="POST"><Number${settings.forward_screen_url?` url="${esc(settings.forward_screen_url)}" method="POST"`:""} statusCallback="${esc(base+"/status")}" statusCallbackMethod="POST" statusCallbackEvent="completed">${esc(settings.forward_number)}</Number></Dial>`);
      }
      // Child status callbacks also cover callers hanging up before Dial's
      // action executes. No parent 'completed' inference: that can be missed.
      const parent=path==="/status"?p.ParentCallSid:p.CallSid;
      if(!sid(parent,"CA")) return new Response("Invalid parent",{status:400});
      const call=await one("client_voice_calls",{client_id:account.client_id,provider_sid:parent,direction:"inbound"});
      if(!call) return new Response("Call not found",{status:404});
      const state=path==="/status"?p.CallStatus:p.DialCallStatus;
      if(!terminal.includes(state)) return new Response("Invalid status",{status:400});
      const duration=Number(path==="/status"?p.CallDuration:p.DialCallDuration);
      if(!terminal.includes(call.status)) {
        const saved=await db.from("client_voice_calls").update({status:state,
          duration:Number.isInteger(duration)&&duration>=0?duration:null,updated_at:new Date().toISOString()})
          .eq("id",call.id).eq("client_id",account.client_id).eq("status",call.status);
        if(saved.error) throw Error("database");
      }
      return xml(path==="/finished"?"<Hangup/>":"");
    } catch {
      // Twilio's configured fallback keeps the previous forwarding behavior
      // if logging is unavailable. That path intentionally preserves caller ID.
      return new Response("Retry later",{status:503});
    }
  };
}
