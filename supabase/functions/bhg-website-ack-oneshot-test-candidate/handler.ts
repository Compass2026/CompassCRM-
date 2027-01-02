import { dispatchWebsiteAck } from '../_shared/communications/website-ack-dispatch-candidate.ts';
type Json=Record<string,unknown>;
type RawRpc=(fn:string,args:Json)=>PromiseLike<{data:unknown,error:unknown}>;
type Deps=Omit<Parameters<typeof dispatchWebsiteAck>[0],'store'>&{rawRpc:RawRpc;testId:string;clientId:string;inquiryId:string};
export function createOneShotAckTest(deps:Deps){
 return async(req:Request)=>{
  if(req.method!=='POST')return Response.json({error:'method_not_allowed'},{status:405});
  const token=req.headers.get('x-compass-one-shot-test-token')??'';
  if(!/^[0-9a-f]{64}$/.test(token))return Response.json({state:'held'},{status:401});
  let reservedMessage:string|null=null;
  const store={async rpc(fn:string,p:Json):Promise<Json>{
   let name:string,args:Json;
   if(fn==='connect_bhg_website_ack_reserve'&&p.p_client===deps.clientId&&p.p_inquiry===deps.inquiryId){name='connect_bhg_ack_test_reserve';args={p_test:deps.testId,p_token:token};}
   else if(fn==='connect_bhg_website_ack_fence'&&p.p_client===deps.clientId&&p.p_inquiry===deps.inquiryId&&reservedMessage&&p.p_message===reservedMessage){name='connect_bhg_ack_test_fence';args={p_test:deps.testId,p_token:token,p_message:reservedMessage};}
   else if(fn==='communication_mark_sent'&&reservedMessage&&p.message_id===reservedMessage){name=fn;args={p};}
   else throw Error('test_rpc_refused');
   const {data,error}=await deps.rawRpc(name,args);
   if(error||!data||typeof data!=='object'||Array.isArray(data))throw Error('test_rpc_unconfirmed');
   const d=data as Json;if(name==='connect_bhg_ack_test_reserve'&&d.state==='reserved'&&typeof d.message_id==='string')reservedMessage=d.message_id;
   return d;
  }};
  const r=await dispatchWebsiteAck({...deps,store},deps.clientId,deps.inquiryId);
  return Response.json(r);
 };
}
