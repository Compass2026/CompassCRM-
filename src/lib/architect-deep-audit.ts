// Independent Architect evidence rubric. These checks are not a new overall
// grade and don't alter the approved website/publishing scorecard.
export const auditGroups = [
 {name:"Website & conversion",checks:[
 ["brand_clarity","Brand and offer clarity","Does the sampled homepage clearly identify the business, services and market?"],
 ["mobile_ux","Mobile experience","Review representative pages at a recorded viewport; document overflow and usable controls."],
 ["navigation","Navigation and service coverage","Sample navigation paths and service pages; distinguish observed pages from full coverage."],
 ["conversion","Conversion paths","Inspect public forms, calls to action and destinations without submitting prospect forms."],
 ["trust","Trust and proof","Inspect visible reviews, portfolio, credentials and consistent real-world identity."]
 ]},
 {name:"Crawl & indexability",checks:[
 ["robots","robots.txt","Open actual robots.txt and record status/directives. Separate OpenAI search from training bots, Google Search from Google-Extended; intentional training opt-out is not an SEO defect. Not proof of indexing."],
 ["sitemap","XML sitemap","Check the declared or public XML sitemap and a sample of listed URLs."],
 ["index_directives","Index directives","Check sampled meta robots and public response X-Robots-Tag; actual index status needs separate proof."],
 ["canonicals","Canonical URLs","Compare sampled canonical tags with the intended URLs; identify inconsistent or absent declarations."],
 ["status_redirects","HTTP status and redirects","Record status and visible redirects for representative links; no full crawl claim from a sample."]
 ]},
 {name:"Technical SEO & site quality",checks:[
 ["https","HTTPS and certificate","Verify the public HTTPS route and certificate behavior without bypassing warnings."],
 ["performance","Performance sample","Record measured device, run date, tool and metric; no invented Core Web Vitals."],
 ["schema","Structured data / schema","Inspect actual JSON-LD or microdata and validate relevant types against observed page content."],
 ["architecture","URL structure and internal linking","Sample crawl paths and descriptive links; no sitewide count unless covered."],
 ["accessibility","Accessibility sample","Check basic labels, focus, text contrast and alternative text on sampled public pages."]
 ]},
 {name:"On-page SEO & content",checks:[
 ["titles","Title tags","Record actual sampled title tags and fit with page intent."],
 ["descriptions","Meta descriptions","Record sampled descriptions and note missing or repeated metadata."],
 ["headings","Heading hierarchy","Inspect actual H1 and subheadings in the sampled pages."],
 ["keyword_intent","Keyword and search intent fit","Compare selected service/location intent against actual public copy; no volume estimate without source."],
 ["freshness","Content quality and freshness","Assess visible date, relevance and substance; record pages sampled."],
 ["duplicate_thin","Duplicate or thin content","Compare sampled near-duplicate pages and thin service/location copy; scope the sample and avoid a sitewide conclusion."]
 ]},
 {name:"Local SEO & listings",checks:[
 ["gbp_identity","Google Business Profile identity","Verify matching name, location/service area and official profile where accessible."],
 ["gbp_completeness","Google Business Profile completeness","Inspect public categories, hours, website and visible attributes; private settings unknown."],
 ["gbp_reviews","Review visibility and response","Record visible rating/count/date or response sample with profile source."],
 ["nap_consistency","Name, address, phone consistency","Compare public official website and independently confirmed profiles; record sources in notes."],
 ["citations","Local citations / directories","Verify actual matching directory URLs and data consistency; no inferred total citation count."],
 ["chatgpt_business_profile","ChatGPT Business Profile / Business Hub","Record actual public business profile presence or authorized Business Hub eligibility, claim, verification and aggregated mentions/clicks where available. Separate from ChatGPT answer visibility; never claim/edit account or send verification."]
 ]},
 {name:"Off-page SEO & authority",checks:[
 ["backlinks","Backlink profile","Record actual referring-page link(s) or authorized tool evidence. No estimated link count without data."],
 ["referring_quality","Referring quality / page and site authority","Assess confirmed referring domains and relevance. Report an authority metric only with exact provider, page/domain scope, source and date; never treat proprietary authority as Google rank."],
 ["link_opportunity","Quality link opportunities","Identify publicly documented partners, associations or resources, distinguishing opportunity from actual link."],
 ["unlinked_mentions","Brand mentions","Locate and verify actual public mentions and link presence; no mass scraping."],
 ["reputation","Independent reputation","Inspect public review platforms, trade references or press; clearly distinguish first-party from independent."]
 ]},
 {name:"Organic & AI search visibility",checks:[
 ["google_organic","Google organic visibility","Record actual query, location, device and date; not found is scoped to observed results."],
 ["bing_organic","Bing organic visibility","Record actual query, location, device and date; not found is scoped to observed results. Authorized Bing Webmaster AI cited URLs/sample phrases are owner metrics, not prospective ranks."],
 ["local_pack","Google local map pack","Record actual query/location/device and observed local-pack rank or separately verified listing; no guessed grid positions."],
 ["bing_places","Bing Places / maps","Verify a matching actual listing or observed query ranking, separately. Record date, market and device."],
 ["apple_maps","Apple Maps","Verify actual Apple Maps listing or observed result rank separately. Record date/market/device. Authorized Apple Business Insights search taps/place-card actions are owner metrics, not ranks."],
 ["competitors","Competitor gap","Verify specific competing result/pages from an observed comparable market and query."],
 ["chatgpt","ChatGPT answers and citations","Record actual prompt/model/mode/date and observed mention or citation if available; no inferred rank."],
 ["claude","Claude answers and citations","Record actual prompt/model/mode/date and observed mention or citation if available; no inferred rank."],
 ["grok","Grok answers and citations","Record actual prompt/model/mode/date and observed mention or citation if available; no inferred rank."]
 ]},
 {name:"Social & publishing consistency",checks:[
 ["social_identity","Social profile identity and engagement","Verify actual official profiles, and sampled public followers, engagement or response evidence if visible; record exact platform/date/window; never guess private analytics."],
 ["social_cadence","Social post cadence","Count complete verified 28-day window of unique posts or mark incomplete scope."],
 ["reels","Short-form video cadence","Count actual public short videos in a defined complete window or keep unavailable."],
 ["blog_cadence","Blog cadence","Inspect visible dated archive for a defined window; do not infer zero from an incomplete archive."],
 ["page_growth","New website pages","Record actual verified new pages and dates; absence of crawl history is not zero."]
 ]},
 {name:"Paid visibility & attribution",checks:[
 ["google_ads","Google ads visibility","Record actual observed ads or accessible public ad-library result; no spend inference."],
 ["meta_ads","Meta ads visibility","Use actual matching public ad-library result only; no inferred budget or conversions."],
 ["tracking_public","Public analytics / tracking signals","Record actual publicly visible scripts or indicators; absence is not proof of no private tracking."],
 ["ga4","Google Analytics (GA4)","Distinguish publicly visible tag from actual authorized GA4 property/access and dated verified measurements. No guessed sessions, conversions or owner metrics."],
 ["gsc","Google Search Console (GSC)","Record authorized property/access, actual indexing evidence and dated Search metrics separately. AI Overviews/AI Mode clicks and CTR only where authorized and recorded; unknown is not zero."],
 ["landing_alignment","Offer and landing-page alignment","Compare publicly visible ad/offer and destination where accessible; no conversion claims."],
 ["consent","Public privacy and consent signals","Review visible notices and controls without legal compliance conclusions or submitting forms."]
 ]},
 {name:"Lead operations & growth readiness",checks:[
 ["contact_channels","Public contact channels","Verify actual advertised phone, email or form destinations, no contact attempts."],
 ["lead_friction","Lead friction / appointment access","Inspect public journey, CTA clarity and booking visibility without submitting."],
 ["response_expectations","Published response expectations","Record actual public hours, response message or policy; never infer reply times."],
 ["offer_campaigns","Current offers, campaigns and QR paths","Verify visible offers, campaign or QR-to-landing-page destination where relevant, and dates; do not scan private codes, submit, or infer conversions."],
 ["crm_visibility","CRM / follow-up readiness","Only publicly verifiable customer-facing indicators; private CRM, automation and response metrics require authorized access."]
 ]},
] as const;
export type AuditCheckId=typeof auditGroups[number]["checks"][number][0];
export const auditChecks=auditGroups.flatMap(group=>group.checks.map(([id,label,method])=>({id,label,method,group:group.name})));
export const auditStatuses=["strong","gap","mixed","unavailable","not_applicable"] as const;
export type AuditFindingStatus=typeof auditStatuses[number];
export const visibilityPlatforms = [
 ["google_organic","Google organic","organic"],["bing_organic","Bing organic","organic"],
 ["local_pack","Google local map pack","maps"],["bing_places","Bing Places / maps","maps"],["apple_maps","Apple Maps","maps"],
 ["chatgpt","ChatGPT","ai"],["claude","Claude","ai"],["grok","Grok","ai"],
] as const;
export type VisibilityId=typeof visibilityPlatforms[number][0];
export const visibilityKinds=["ranked","listing_verified","not_seen_in_sample","mentioned","not_mentioned_in_sample","unavailable","not_applicable"] as const;
export type VisibilityKind=typeof visibilityKinds[number];
export type VisibilityObservation={kind:VisibilityKind;query:string;market:string;environment:string;rank?:number;citation_url?:string};
export const visibilityNames:Record<VisibilityKind,string>={ranked:"Observed rank",listing_verified:"Listing verified · rank unverified",not_seen_in_sample:"Not seen in sampled results",mentioned:"Mention observed",not_mentioned_in_sample:"Not mentioned in sampled answer",unavailable:"Unavailable / limited",not_applicable:"Not applicable"};
export const visibilityPlatform=(id:string)=>visibilityPlatforms.find(platform=>platform[0]===id);
export function allowedVisibilityKinds(id:string):readonly VisibilityKind[]{
 const platform=visibilityPlatform(id);
 if(!platform)return [];
 if(platform[2]==="ai")return ["mentioned","not_mentioned_in_sample","unavailable","not_applicable"];
 if(platform[2]==="maps")return ["ranked","listing_verified","not_seen_in_sample","unavailable","not_applicable"];
 return ["ranked","not_seen_in_sample","unavailable","not_applicable"];
}
export type AuditFinding={status:AuditFindingStatus; observed_on:string; source:string; source_kind?:"client_record"; observation:string; scope:string; corrective_action:string; visibility?:VisibilityObservation};
export type DeepAuditEvidence=Partial<Record<AuditCheckId,AuditFinding>>;
export const statusNames:Record<AuditFindingStatus|"not_checked",string>={
 strong:"Strength observed",gap:"Gap observed",mixed:"Mixed evidence",unavailable:"Unavailable / limited",not_applicable:"Not applicable",not_checked:"Not checked"
};
const isCheckId=(value:string):value is AuditCheckId=>auditChecks.some(check=>check.id===value);
const isStatus=(value:string):value is AuditFindingStatus=>auditStatuses.some(status=>status===value);
function isoDate(value:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const date=new Date(value+"T00:00:00Z");return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;}
export function evidenceUrl(value:string){
 try{const url=new URL(value);return value.length<=2048&&/^https?:\/\/[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z0-9.-]+(?:[/?#][^\s]*)?$/.test(value)&&!url.username&&!url.password&&!url.port&&!/^[0-9.]+$/.test(url.hostname)&&/\.[a-z][a-z0-9-]*$/i.test(url.hostname)&&!/(?:^|\.)(?:localhost|local|internal|lan|home|onion)$/i.test(url.hostname);}
 catch{return false;}
}
const bounded=(value:unknown,max:number):value is string=>typeof value==="string"&&value.trim().length>0&&value.length<=max;
function validateVisibility(id:string,value:unknown,status:AuditFindingStatus):value is VisibilityObservation{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const item=value as Record<string,unknown>,allowed=["kind","query","market","environment","rank","citation_url"];
 if(Object.keys(item).some(k=>!allowed.includes(k))||!["kind","query","market","environment"].every(k=>typeof item[k]==="string"))return false;
 const v=item as VisibilityObservation;
 if(!allowedVisibilityKinds(id).includes(v.kind)||!bounded(v.query,400)||!bounded(v.market,200)||!bounded(v.environment,160))return false;
 if((v.kind==="unavailable")!==(status==="unavailable")||(v.kind==="not_applicable")!==(status==="not_applicable"))return false;
 if(v.kind==="ranked"){if(!Number.isInteger(v.rank)||v.rank!<1||v.rank!>1000)return false;}
 else if(v.rank!==undefined)return false;
 if(v.citation_url!==undefined&&(visibilityPlatform(id)?.[2]!=="ai"||v.kind!=="mentioned"||typeof v.citation_url!=="string"||!evidenceUrl(v.citation_url)))return false;
 return true;
}
// An existing client record source uses a same-client relative CRM route only.
export function clientRecordSource(value:string,clientId:string|undefined){
 return !!clientId&&/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(clientId)
  &&new RegExp("^/clients/"+clientId+"(?:/(?:growth|keywords|maps|social|content|intelligence|authority|backlinks|citations|foundation|reports|inquiries|visibility-audit))?$","i").test(value);
}
export function validateFinding(value:unknown,today:string,id?:string,clientId?:string):value is AuditFinding{
 if(!value||typeof value!=="object"||Array.isArray(value))return false;
 const item=value as Record<string,unknown>,isSearch=Boolean(id&&visibilityPlatform(id));
 const fields=["status","observed_on","source","observation","scope","corrective_action"];
 const clientRecord=item.source_kind==="client_record";
 if(Object.keys(item).length!==fields.length+(isSearch?1:0)+(clientRecord?1:0)||!fields.every(key=>typeof item[key]==="string"))return false;
 const f=item as AuditFinding;
 return isStatus(f.status)&&isoDate(f.observed_on)&&f.observed_on<=today&&(clientRecord?clientRecordSource(f.source,clientId):evidenceUrl(f.source))&&bounded(f.observation,1200)&&bounded(f.scope,600)&&bounded(f.corrective_action,600)
 &&(isSearch?validateVisibility(id!,f.visibility,f.status):f.visibility===undefined);
}
export function readFinding(form:FormData,today:string,clientId?:string):{id:AuditCheckId;finding:AuditFinding;note:string}|{error:string}{
 const text=(key:string)=>{const v=form.get(key);return typeof v==="string"?v.trim():"";};
 const id=text("check_id");const status=text("status");const note=text("change_note");
 if(!isCheckId(id))return {error:"Choose one of the audit checks."};
 if(!isStatus(status))return {error:"Choose an observed evidence status."};
 const finding:AuditFinding={status,observed_on:text("observed_on"),source:text("source"),observation:text("observation"),scope:text("scope"),corrective_action:text("corrective_action")};
 if(text("source_kind")==="client_record")finding.source_kind="client_record";
 if(visibilityPlatform(id)){
  const kind=text("presence") as VisibilityKind;
  const v:VisibilityObservation={kind,query:text("query"),market:text("market"),environment:text("environment")};
  if(text("rank"))v.rank=Number(text("rank"));
  if(text("citation_url"))v.citation_url=text("citation_url");
  finding.visibility=v;
 }
 if(!validateFinding(finding,today,id,clientId))return {error:"Record a real observation, public source/date/scope, a corrective action and, for search visibility, actual query/market/environment with the appropriate presence result."};
 if(!note||note.length>1000)return {error:"Record a concise reason for this evidence update."};
 return {id,finding,note};
}
// Missing or malformed values never become a positive/negative check or score.
export function normalizedEvidence(value:unknown,today:string,clientId?:string):DeepAuditEvidence{
 const result:DeepAuditEvidence={};
 if(!value||typeof value!=="object"||Array.isArray(value))return result;
 for(const [id,item] of Object.entries(value))if(isCheckId(id)&&validateFinding(item,today,id,clientId))result[id]=item;
 return result;
}
export function auditCoverage(evidence:DeepAuditEvidence){
 const counts={strong:0,gap:0,mixed:0,unavailable:0,not_applicable:0,not_checked:0};
 for(const check of auditChecks)counts[evidence[check.id]?.status??"not_checked"]++;
 return {counts,total:auditChecks.length,recorded:auditChecks.length-counts.not_checked,assessed:counts.strong+counts.gap+counts.mixed};
}
