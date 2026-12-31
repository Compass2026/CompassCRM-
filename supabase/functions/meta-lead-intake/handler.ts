// Review-only receive-only adapter. No Deno entry point or deployed route.
// Only generated Zernio v2 whsec_ signing keys are accepted. Store must
// atomically persist an approved binding and both delivery + lead identities.
export type Binding = { accountId:string; formId:string; clientId:string; enabled:boolean };
export type Lead = {
  deliveryId:string; accountId:string; formId:string; leadgenId:string; clientId:string;
  submittedAt:string; publisherPlatform:"facebook"|"instagram"|null;
  campaignId:string|null; adId:string|null; adsetId:string|null; organic:boolean;
  name:string|null; email:string|null; phone:string|null;
};
export type Store = {
  // Lookup must be authoritative, never inferred from names or event clientId.
  binding(accountId:string, formId:string):Promise<Binding|null>;
  // Revalidate the enabled binding under transaction lock. Return a durable
  // receipt only after commit; dedupe exact lead identity incl account/form.
  save(lead:Lead):Promise<"saved"|"duplicate"|"conflict"|"disabled">;
};
type Obj = Record<string, unknown>;
const obj = (v:unknown):Obj|null => v && typeof v==="object" && !Array.isArray(v) ? v as Obj : null;
const id = (v:unknown):v is string => typeof v==="string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const b64 = (x:string):Uint8Array|null => {
  try { if (!/^[A-Za-z0-9+/]+={0,2}$/.test(x)) return null; return Uint8Array.from(atob(x), c=>c.charCodeAt(0)); } catch { return null; }
};
const reply = (status:number, code:string) => new Response(JSON.stringify({code}),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const bytes = new TextEncoder();
async function signed(req:Request,raw:Uint8Array,secret:string,now:number):Promise<boolean> {
  const eventId=req.headers.get("webhook-id")??"", ts=req.headers.get("webhook-timestamp")??"";
  if (!id(eventId)||!/^\d{10}$/.test(ts)||Math.abs(Math.floor(now/1000)-Number(ts))>300||!secret.startsWith("whsec_")) return false;
  const key=b64(secret.slice(6)); if (!key || key.length!==32) return false;
  const prefix=bytes.encode(eventId+"."+ts+"."); const data=new Uint8Array(prefix.length+raw.length);
  data.set(prefix); data.set(raw,prefix.length);
  const k=await crypto.subtle.importKey("raw",key as BufferSource,{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  for (const part of (req.headers.get("webhook-signature")??"").split(/\s+/).slice(0,8)) {
    if (!part.startsWith("v1,")) continue;
    const sig=b64(part.slice(3)); if (sig?.length===32 && await crypto.subtle.verify("HMAC",k,sig as BufferSource,data)) return true;
  }
  return false;
}
async function boundedBody(req:Request):Promise<Uint8Array|null> {
  const reader=req.body?.getReader(); if (!reader) return null;
  const chunks:Uint8Array[]=[]; let total=0;
  try { while (true) { const {done,value}=await reader.read(); if(done) break; total+=value.length;
    if(total>32768){await reader.cancel();return null;} chunks.push(value); } }
  finally {reader.releaseLock();}
  const result=new Uint8Array(total); let offset=0; for(const c of chunks){result.set(c,offset);offset+=c.length;} return result;
}
function value(v:unknown,max:number):string|null {
  return typeof v==="string"&&v.length<=max&&v.trim()?v.trim():null;
}
function reference(v:unknown):string|null { return id(v)?v:null; }
export function createMetaLeadIntake(deps:{store:Store; enabled:boolean; secret:string; now?:()=>number}) {
  return async (req:Request):Promise<Response>=>{
    try {
      if(!deps.enabled) return reply(503,"disabled");
      if(req.method!=="POST") return reply(405,"post_only");
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type")??"")) return reply(415,"json_only");
      const raw=await boundedBody(req); if(!raw) return reply(413,"body_too_large");
      const now=(deps.now??Date.now)();
      if(!await signed(req,raw,deps.secret,now)) return reply(401,"unauthorized");
      let event:Obj|null; try{event=obj(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)));}catch{return reply(400,"invalid");}
      if(!event||event.id!==req.headers.get("webhook-id")||event.apiVersion!==2) return reply(400,"invalid_envelope");
      // Delivery tests must never be projected into real lead records.
      if(event.type==="webhook.test"||event.test===true) return reply(200,"test_only");
      if(event.type!=="lead.received") return reply(422,"unsupported_event");
      const lead=obj(obj(event.data)?.object);
      if(event.dataTruncated===true||!lead||lead.contentNotRetained===true) return reply(503,"provider_reconciliation_required");
      if(lead.platform!=="meta"||!id(lead.accountId)||!id(lead.formId)||!id(lead.leadgenId)) return reply(422,"invalid_source");
      const binding=await deps.store.binding(lead.accountId,lead.formId);
      if(!binding?.enabled||binding.accountId!==lead.accountId||binding.formId!==lead.formId||!id(binding.clientId)) return reply(403,"unmapped_source");
      const fields=obj(lead.fields); if(!fields) return reply(503,"provider_reconciliation_required");
      const time=typeof lead.createdTime==="string"?Date.parse(lead.createdTime):NaN;
      if(!Number.isFinite(time)||time>now+300000||typeof lead.isOrganic!=="boolean") return reply(422,"invalid_provenance");
      const name=value(fields.full_name,200)??value([value(fields.first_name,100),value(fields.last_name,100)].filter(Boolean).join(" "),200);
      const rawEmail=value(fields.email,254); const email=rawEmail&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(rawEmail)?rawEmail:null;
      const phone=value(fields.phone_number,60)??value(fields.phone,60);
      if(!name||(!email&&!phone)) return reply(503,"field_mapping_required");
      const result=await deps.store.save({deliveryId:event.id as string,accountId:binding.accountId,formId:binding.formId,clientId:binding.clientId,leadgenId:lead.leadgenId,
        submittedAt:new Date(time).toISOString(),publisherPlatform:lead.publisherPlatform==="facebook"||lead.publisherPlatform==="instagram"?lead.publisherPlatform:null,
        campaignId:reference(lead.campaignId),adId:reference(lead.adId),adsetId:reference(lead.adsetId),organic:lead.isOrganic,name,email,phone});
      // No sends, consent claims, or ads mutations. No raw payload logging.
      if(result==="saved"||result==="duplicate") return reply(200,result);
      return reply(result==="conflict"?409:403,result);
    }catch {return reply(503,"unavailable");}
  };
}
