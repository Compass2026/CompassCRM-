// PRIVATE CANDIDATE. Dedicated worker secret, server-selected tenant and bounded
// list. No scheduler is installed. No request body selects tenants/recipients.
import { dispatchWebsiteAck } from '../_shared/communications/website-ack-dispatch-candidate.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const equal=async(a:string,b:string)=>{const e=new TextEncoder();const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',e.encode(a)),crypto.subtle.digest('SHA-256',e.encode(b))]);const u=new Uint8Array(x),v=new Uint8Array(y);let d=0;for(let i=0;i<u.length;i++)d|=u[i]^v[i];return d===0};

 // The shared Communications store accepts only its own {p: jsonb} write RPCs.
 // The ACK worker instead uses a narrow adapter for the two named-argument
 // reservation/fence functions and the existing JSON-envelope status function.
type RawRpc = (fn:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown,error:unknown}>;
export function createWebsiteAckStore(rawRpc:RawRpc){
 return {async rpc(fn:string,p:Record<string,unknown>):Promise<Record<string,unknown>>{
  let args:Record<string,unknown>;
  switch(fn){
   case 'connect_bhg_website_ack_reserve': args={p_client:p.p_client,p_inquiry:p.p_inquiry};break;
   case 'connect_bhg_website_ack_fence': args={p_client:p.p_client,p_inquiry:p.p_inquiry,p_message:p.p_message};break;
   case 'communication_mark_sent': args={p};break;
   default: throw Error('ack_rpc_refused');
  }
  const {data,error}=await rawRpc(fn,args);
  if(error||!data||typeof data!=='object'||Array.isArray(data))throw Error('ack_rpc_unconfirmed');
  return data as Record<string,unknown>;
 }};
}

type Deps = Parameters<typeof dispatchWebsiteAck>[0] & { configuredTenant:string|null; enabled:boolean; workerSecret:string|null; list(client:string):Promise<unknown> };
export function createWebsiteAckWorker(deps:Deps){return async (req:Request)=>{
 if(req.method!=='POST')return Response.json({error:'method_not_allowed'},{status:405});
 const auth=req.headers.get('x-compass-ack-worker-secret')??'';
 if(!deps.workerSecret||deps.workerSecret.length<32||!(await equal(auth,deps.workerSecret)))return Response.json({error:'unauthorized'},{status:401});
 if(!deps.enabled||!deps.configuredTenant||!uuid.test(deps.configuredTenant))return Response.json({state:'disabled',attempts:0});
 let rows:unknown;try{rows=await deps.list(deps.configuredTenant)}catch{return Response.json({state:'unavailable'},{status:503})}
 if(!Array.isArray(rows)||rows.length>10||!rows.every(v=>typeof v==='string'&&uuid.test(v))||new Set(rows).size!==rows.length)return Response.json({state:'invalid_candidates'},{status:503});
 const states:Record<string,number>={};for(const id of rows){const r=await dispatchWebsiteAck(deps,deps.configuredTenant,id);const state=String(r.state);states[state]=(states[state]??0)+1;}
 return Response.json({state:'complete',checked:rows.length,states});
}}

// A scheduled wake uses expiring, single-consumption proof issued by the
// private database cron function. No permanent secret in the HTTP queue and
// no client/inquiry selection from the incoming request.
export function createScheduledWebsiteAckHandler(deps:Deps,clientId:string,consume:(client:string,token:string)=>Promise<boolean>){
 const original=createWebsiteAckWorker(deps);
 return async(req:Request)=>{
  if(req.method!=='POST')return original(req);
  const token=req.headers.get('x-compass-ack-schedule-token');
  if(token===null)return original(req);
  if(!/^[0-9a-f]{64}$/.test(token))return Response.json({error:'unauthorized'},{status:401});
  let allowed=false;try{allowed=await consume(clientId,token)}catch{return Response.json({state:'unavailable'},{status:503})}
  if(!allowed)return Response.json({error:'unauthorized'},{status:401});
  const scheduled=createWebsiteAckWorker({...deps,configuredTenant:clientId,enabled:true,workerSecret:token});
  return scheduled(new Request(req.url,{method:'POST',headers:{'x-compass-ack-worker-secret':token}}));
 };
}
