/** Reporting acceptance is not onboarding status or a provider grant. */
export const SOURCES = {
 ga4:{label:"Google Analytics 4",owner:"Harbor / Beacon",scope:"web",route:"growth",days:7},
 gsc:{label:"Google Search Console",owner:"Harbor / Beacon",scope:"web",route:"growth",days:45},
 bing_webmaster:{label:"Bing Webmaster + AI citations",owner:"Beacon",scope:"web",route:"onboarding",days:45},
 gbp:{label:"Google Business Profile",owner:"Harbor / Pulse",scope:"local",route:"citations",days:45},
 apple:{label:"Apple Business Connect",owner:"Harbor",scope:"local",route:"citations",days:45},
 bing_places:{label:"Bing Places",owner:"Harbor",scope:"local",route:"citations",days:45},
 chatgpt:{label:"ChatGPT Business / AI visibility",owner:"Beacon",scope:"web",route:"visibility-audit",days:45},
 citations:{label:"Citations & reviews",owner:"Beacon",scope:"local",route:"citations",days:45},
 rankings:{label:"Core50 · Google/Bing/maps",owner:"Beacon",scope:"web",route:"keywords",days:14},
 backlinks:{label:"Earned backlinks",owner:"Beacon",scope:"web",route:"backlinks",days:45},
 social:{label:"Native social insights",owner:"Pulse / Muse / Kai",scope:"web",route:"social",days:14},
 delivery:{label:"5/5/3/1 delivery & campaigns",owner:"Pulse / Forge",scope:"web",route:"authority",days:7},
 intake:{label:"All inquiries / lead channels",owner:"Relay",scope:"client",route:"inquiries",days:7},
 outcomes:{label:"Qualified leads, wins & revenue",owner:"Relay",scope:"client",route:"reports",days:45},
 paid:{label:"Google / Meta / LSA ads",owner:"Vector",scope:"client",route:"reports",days:14},
 commerce:{label:"Booking / commerce / native CRM",owner:"Relay",scope:"client",route:"reports",days:45},
 baseline:{label:"Actual Day Zero & reporting start",owner:"Beacon / Harbor",scope:"client",route:"growth",days:3650},
} as const;
export type SourceKey=keyof typeof SOURCES;
export const STATUSES={unreviewed:"Not reviewed",missing:"Missing",requested:"Access requested",partial:"Partial / connected",blocked:"Blocked",verified:"Verified",not_applicable:"Not applicable"} as const;
export type Status=keyof typeof STATUSES;
export type ScopeKind="client"|"site"|"brand"|"location";
export type Review={client_id:string;scope_kind:ScopeKind;scope_id:string;source_key:SourceKey;revision:number;status:Status;identity_note:string;evidence_note:string;data_through:string|null;baseline_on:string|null;next_action:string;recorded_at:string;recorded_by:string};
export type ReviewInsert=Omit<Review,"recorded_at"|"recorded_by">;
type Site={id:string;client_id:string;url:string|null};
type Brand={id:string;client_id:string;name:string;website_url:string;blog_site_id:string|null;status:string};
type Location={id:string;client_id:string;label:string;status:string};
export type Scope={kind:ScopeKind;id:string;label:string;group:"web"|"local"|"client";unresolved?:boolean;siteId?:string};
export function scopes(clientId:string,sites:Site[],brands:Brand[],locations:Location[]):Scope[]{
 const b=brands.filter(x=>x.client_id===clientId && ["draft","approved"].includes(x.status));
 const s=sites.filter(x=>x.client_id===clientId && !b.some(y=>y.blog_site_id===x.id));
 const l=locations.filter(x=>x.client_id===clientId && x.status==="active");
 const web:Scope[]=[...b.map(x=>({kind:"brand" as const,id:x.id,label:x.name+" · "+x.website_url,group:"web" as const,siteId:x.blog_site_id??undefined,unresolved:!x.website_url})),...s.map(x=>({kind:"site" as const,id:x.id,label:x.url??"Website URL not recorded",group:"web" as const,siteId:x.id,unresolved:!x.url}))];
 return [...(web.length?web:[{kind:"client" as const,id:clientId,label:"Website scope unresolved",group:"web" as const,unresolved:true}]),...(l.length?l.map(x=>({kind:"location" as const,id:x.id,label:x.label,group:"local" as const})):[{kind:"client" as const,id:clientId,label:"Location scope unresolved",group:"local" as const,unresolved:true}]),{kind:"client",id:clientId,label:"Shared client outcomes",group:"client"}];
}
export const ONBOARDING_LINKS:Partial<Record<SourceKey,string[]>>={
 ga4:["ga4_stream","ga4_reporting"],gsc:["gsc_verified"],bing_webmaster:["bing_webmaster"],
 gbp:["gbp_ownership","zernio_gbp","citation_gbp"],apple:["citation_apple"],bing_places:["citation_bing_places"],
 citations:["citation_bbb","citation_yelp","citation_nextdoor","citation_mapquest"],social:["zernio_facebook","social_profile_links"],
 delivery:["website_live_measured"]
};
export function matchingOnboarding(scope:Scope,source:SourceKey,rows:{item_key:string;site_id:string|null;location_id:string|null;status:string;title:string;last_verified_at:string|null}[]){
 const keys=ONBOARDING_LINKS[source]??[];
 return rows.filter(r=>keys.includes(r.item_key)&&((scope.kind==="site"||scope.kind==="brand")&&!!scope.siteId&&r.site_id===scope.siteId||scope.kind==="location"&&r.location_id===scope.id));
}
export const keysFor=(scope:Scope)=> (Object.keys(SOURCES) as SourceKey[]).filter(k=>SOURCES[k].scope===scope.group);
export function displayState(review:Review|undefined,source:SourceKey,today:string,unresolved=false){
 if(!review)return "unreviewed";
 if(review.status!=="verified")return review.status;
 if(unresolved || !review.data_through || !review.recorded_at)return "partial";
 const days=(Date.parse(today)-Date.parse(review.data_through))/86400000;
 const verificationAge=(Date.parse(today)-Date.parse(review.recorded_at.slice(0,10)))/86400000;
 return days>SOURCES[source].days || verificationAge>60 || days<0 || verificationAge<0?"stale":"verified";
}
export function prepareReview(input:Record<string,string>,clientId:string,scope:Scope,source:SourceKey,revision:number,today:string):ReviewInsert{
 if(!keysFor(scope).includes(source)||!Object.hasOwn(STATUSES,input.status))throw Error("Invalid source or status.");
 if(!Number.isSafeInteger(revision)||revision<1)throw Error("Refresh before saving.");
 const field=(k:string,n:number)=>{const v=(input[k]??"").trim();if(v.length>n)throw Error("Check "+k.replaceAll("_"," "));return v;};
 const identity_note=field("identity_note",400),evidence_note=field("evidence_note",1600),next_action=field("next_action",600);
 if(/(password|passwd|api[_ -]?key|secret|token)\s*[:=]/i.test(identity_note+" "+evidence_note+" "+next_action))throw Error("Do not store credentials.");
 const date=(k:string)=>{const d=field(k,10);if(!d)return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d||d>today)throw Error("Enter a valid evidence date, not in the future.");return d;};
 const data_through=date("data_through"),baseline_on=date("baseline_on"),status=input.status as Status;
 if(status==="verified"&&(scope.unresolved||!identity_note||!evidence_note||!data_through))throw Error("Confirm exact scope, native access and measured evidence before verifying.");
 if(status==="verified"&&source==="baseline"&&!baseline_on)throw Error("Record the actual evidenced baseline date.");
 if(status==="not_applicable"&&!evidence_note)throw Error("Explain why this source is not applicable.");
 if(["missing","requested","partial","blocked"].includes(status)&&!next_action)throw Error("Add the next action.");
 if(baseline_on&&(!data_through||baseline_on>data_through))throw Error("Baseline must not follow the measured window.");
 return {client_id:clientId,scope_kind:scope.kind,scope_id:scope.id,source_key:source,revision,status,identity_note,evidence_note,data_through,baseline_on,next_action};
}
