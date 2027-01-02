// PRIVATE CANDIDATE. No route, cron, or production deployment imports this.
// The service-only DB reservation owns the consent check, exact receipt,
// canonical pending ledger and one-shot uniqueness. Returning `reserved`
// is the only authority to dispatch. Unknown outcomes are not retried.
import { ProviderError, type SubaccountCredential, type MessagingProvider } from './provider.ts';

type Json = Record<string, unknown>;
type Store = { rpc(fn:string,p:Record<string,unknown>):Promise<Json> };
type Deps = {store:Store; provider:Pick<MessagingProvider,'sendMessage'>; credentials(accountSid:string):Promise<SubaccountCredential|null>; callbackBase():Promise<string>};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sid = (prefix:string,v:unknown):v is string => typeof v==='string' && new RegExp('^'+prefix+'[0-9a-f]{32}$','i').test(v);
const phone = /^\+[1-9][0-9]{7,14}$/;
export async function dispatchWebsiteAck(deps:Deps,clientId:string,inquiryId:string):Promise<Json> {
 if(!uuid.test(clientId)||!uuid.test(inquiryId))return {state:'held',reason:'invalid_identifier'};
 let ticket:Json;
 try{ticket=await deps.store.rpc('connect_bhg_website_ack_reserve',{p_client:clientId,p_inquiry:inquiryId})}catch{return {state:'held',reason:'reservation_not_confirmed'}};
 if(ticket.state!=='reserved')return {state:ticket.state==='already_reserved'?'already_reserved':'held'};
 const messageId=String(ticket.message_id??'');
 // Reject malformed or ambiguous provider targets before any provider call.
 if(!uuid.test(messageId)||!sid('AC',ticket.account_sid)||!sid('MG',ticket.messaging_service_sid)||typeof ticket.to!=='string'||!phone.test(ticket.to)||typeof ticket.from!=='string'||!phone.test(ticket.from)||typeof ticket.body!=='string'||!ticket.body.trim()||ticket.body.length>480)return {state:'uncertain',reason:'invalid_reserved_ticket'};
 const result=(state:string)=>({state,message_id:messageId});
 const mark=async(p:Json)=>{try{await deps.store.rpc('communication_mark_sent',{message_id:messageId,...p});return true}catch{return false}};
 let c:SubaccountCredential|null;let base:string;
 try{c=await deps.credentials(ticket.account_sid);base=await deps.callbackBase();}catch{return result('uncertain')}
 // Resolve the expected subaccount only; never use a parent key or another
 // tenant's credentials. A failed reservation can't be sent on a later run.
 if(!c||c.scope!=='subaccount'||c.accountSid.toLowerCase()!==ticket.account_sid.toLowerCase()){
  return result(await mark({error_code:'compass_ack_credentials_unavailable',error_message:'Approved sender credentials unavailable'})?'failed':'uncertain');
 }
 let callback: URL;
 try{callback=new URL(base);if(callback.protocol!=='https:'||callback.username||callback.password||callback.search||callback.hash)throw Error();}catch{return result('uncertain')}
 try{
  // A fresh database fence runs after credential resolution. A lost fence
  // response also means no send; never reserve or fence again.
  const fence = await deps.store.rpc('connect_bhg_website_ack_fence',{p_client:clientId,p_inquiry:inquiryId,p_message:messageId});
  if (fence.allowed !== true) return result(await mark({error_code:'compass_ack_held',error_message:'Final consent or sender check held the acknowledgment'})?'held':'uncertain');
  // Explicit From as well as MessagingServiceSid forces the verified exact
  // sender; the provider adapter used here must preserve both (see tests).
  const s=await deps.provider.sendMessage(c,{messagingServiceSid:ticket.messaging_service_sid,from:ticket.from,exactSender:true,to:ticket.to,body:ticket.body,statusCallbackUrl:`${callback.href.replace(/\/$/,'')}/messages/status?m=${messageId}`});
  if(!sid('SM',s.sid)&&!sid('MM',s.sid))return result('uncertain');
  return result(await mark({provider_message_sid:s.sid,provider_status:s.status,error_code:s.errorCode,error_message:s.errorMessage})?'submitted':'uncertain');
 }catch(e){
  if(e instanceof ProviderError&&e.status>=400&&e.status<500){return result(await mark({error_code:e.code??String(e.status),error_message:'Provider declined the acknowledgment'})?'failed':'uncertain')}
  return result('uncertain');
 }
}
