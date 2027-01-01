// PRIVATE CANDIDATE. Dedicated worker secret, server-selected tenant and bounded
// list. No scheduler is installed. No request body selects tenants/recipients.
import { dispatchWebsiteAck } from '../_shared/communications/website-ack-dispatch-candidate.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const equal=async(a:string,b:string)=>{const e=new TextEncoder();const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',e.encode(a)),crypto.subtle.digest('SHA-256',e.encode(b))]);const u=new Uint8Array(x),v=new Uint8Array(y);let d=0;for(let i=0;i<u.length;i++)d|=u[i]^v[i];return d===0};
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
