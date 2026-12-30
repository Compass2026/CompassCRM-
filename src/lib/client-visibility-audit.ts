import { centralDate } from "./compass-sales.ts";
import type { PublicWebsiteReview } from "./architect-scorecard";
import type { DeepAuditEvidence, AuditFinding } from "./architect-deep-audit";
export type ClientAuditKind="finding"|"website"|"roadmap"|"baseline";
export type ClientAuditWrite={client_id:string;revision:number;kind:ClientAuditKind;evidence:DeepAuditEvidence;website_review:PublicWebsiteReview|null;plan_30:string|null;plan_60:string|null;plan_90:string|null;change_note:string};
export type ClientAuditRevision=ClientAuditWrite&{recorded_by:string;recorded_at:string};
export const snapshotFields=(value?:ClientAuditRevision|null)=>({evidence:value?.evidence??{},website_review:value?.website_review??null,plan_30:value?.plan_30??null,plan_60:value?.plan_60??null,plan_90:value?.plan_90??null});
export type DeliveryChannel="social"|"blog"|"gbp"|"pages";
export type ClientDelivery={start:string;end:string;rows:Record<DeliveryChannel,{count:number|null;detail:string;source:string|null}>};
type SocialReceipt={client_id:string;platform:string;social_account_id:string|null;publish_status:string;published_at:string|null;published_url:string|null;external_post_id:string|null};
type BlogReceipt={client_id:string;status:string;published_at:string|null;published_url:string|null};
export function completeDeliveryWindow(today:string){
 const shift=(n:number)=>{const d=new Date(today+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 return {start:shift(-28),end:shift(-1),queryStart:shift(-29)+"T00:00:00Z",queryEnd:shift(1)+"T00:00:00Z"};
}
const receiptURL=(s:string|null)=>{if(!s)return null;try{const u=new URL(s);if(!["https:","http:"].includes(u.protocol)||u.username||u.password)return null;return u.href.replace(/\/$/,"");}catch{return null;}};
export function recordedDelivery(clientId:string,today:string,social:SocialReceipt[]|null,blog:BlogReceipt[]|null):ClientDelivery{
 const {start,end}=completeDeliveryWindow(today);
 const inWindow=(stamp:string|null)=>{if(!stamp)return false;const d=new Date(stamp);if(!Number.isFinite(d.getTime()))return false;const day=centralDate(d);return day>=start&&day<=end;};
 const cards=(platform:"social"|"gbp")=>{
  if(social===null)return {count:null,detail:"Complete CRM receipt read unavailable; no count inferred.",source:null};
  const posts=social.filter(p=>p.client_id===clientId&&p.publish_status==="published"&&inWindow(p.published_at)&&(platform==="gbp"?p.platform==="google_business":p.platform!=="google_business"));
  const ids=new Set<string>(),knownURLs=new Set<string>(),urlOnly=new Set<string>();
  for(const p of posts){
   const url=receiptURL(p.published_url);
   if(p.external_post_id?.trim()){
    ids.add(p.platform+"|"+(p.social_account_id??"")+"|"+p.external_post_id.trim());
    if(url)knownURLs.add(p.platform+"|"+url);
   }else if(url)urlOnly.add(p.platform+"|"+url);
  }
  const distinctCount=ids.size+[...urlOnly].filter(url=>!knownURLs.has(url)).length;
  return {count:distinctCount,detail:"Distinct recorded CRM publication receipts; not a live probe or total external activity.",source:"/clients/"+clientId+"/social"};
 };
 const blogCount=blog===null?null:new Set(blog.filter(p=>p.client_id===clientId&&p.status==="published"&&inWindow(p.published_at)).map(p=>receiptURL(p.published_url)).filter(Boolean)).size;
 return {start,end,rows:{social:cards("social"),gbp:cards("gbp"),blog:{count:blogCount,detail:blogCount===null?"Complete CRM blog-receipt read unavailable.":"Distinct published URLs in CRM blog publication receipts; not a live URL probe.",source:blogCount===null?null:"/clients/"+clientId+"/content"},pages:{count:null,detail:"No explicit distinct new-page publication receipt ledger verified. Pushes and refreshes are not new-page delivery.",source:null}}};
}
export function comparableFinding(baseline:AuditFinding|undefined,latest:AuditFinding|undefined){
 if(!baseline||!latest)return null;
 if(latest.observed_on<baseline.observed_on)return null;
 const a=baseline.visibility,b=latest.visibility;
 if(!a||!b||a.kind!=="ranked"||b.kind!=="ranked"||a.rank===undefined||b.rank===undefined||a.query!==b.query||a.market!==b.market||a.environment!==b.environment||baseline.scope!==latest.scope)return null;
 return a.rank-b.rank;
}
