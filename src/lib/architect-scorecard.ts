export const channels = [
  { id: "social", label: "Social posts", weekly: 5, target: 20, detail: "Including 2 Reels / week" },
  { id: "blog", label: "Blog posts", weekly: 3, target: 12, detail: "12 / 28 days" },
  { id: "gbp", label: "Google Business Profile", weekly: 5, target: 20, detail: "20 / 28 days" },
  { id: "pages", label: "New webpages", weekly: 1, target: 4, detail: "4 / 28 days" },
] as const;
type Channel = typeof channels[number]["id"];
export type VerifiedCadenceEvidence = { count:number; start:string; end:string; source:string; complete:true };
export type CadenceEvidence = Partial<Record<Channel,VerifiedCadenceEvidence>>;
const day = (s:string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const d = Date.parse(s+"T00:00:00.000Z");
  return Number.isFinite(d) && new Date(d).toISOString().slice(0,10)===s ? d : NaN;
};
function valid(e:VerifiedCadenceEvidence|undefined,asOf:string):e is VerifiedCadenceEvidence {
  if (!e || e.complete!==true || !Number.isSafeInteger(e.count) || e.count<0 || day(e.end)-day(e.start)!==27*86400000 || !(day(e.end)<day(asOf))) return false;
  try { const u=new URL(e.source); return (u.protocol==="https:"||u.protocol==="http:")&&e.source.length<=2048&&/^https?:\/\/[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^\s]*)?$/.test(e.source)&&!u.username&&!u.password&&!u.port&&u.hostname.includes("."); }
  catch { return false; }
}
export function gradeBand(score:number) { return score>=90 ? "A" : score>=80 ? "B" : score>=70 ? "C" : score>=60 ? "D" : "F"; }
export function cadenceGrade(evidence:CadenceEvidence,asOf:string) {
  const measured=channels.filter(c=>valid(evidence[c.id],asOf));
  const sameWindow=measured.length===4 && measured.every(c=>evidence[c.id]?.start===evidence.social?.start&&evidence[c.id]?.end===evidence.social?.end);
  const score=sameWindow?Math.floor(channels.reduce((sum,c)=>sum+25*Math.min(evidence[c.id]!.count/c.target,1),0)+1e-9):null;
  return {score, grade:score===null?null:gradeBand(score), coverage:measured.length, rows:channels.map(c=>{const e=evidence[c.id];return {...c,evidence:valid(e,asOf)?e:null};})};
}
const clean=(s:string)=>s.trim().replace(/^[-–:;\s]+|[-–:;\s]+$/g,"");
const compact=(s:string,max=240)=>s.length<=max?s:s.slice(0,max).replace(/\s+\S*$/,"")+"…";
// Legacy text is not numeric proof. Only display an explicitly written
// observation (e.g. last listed date) with a qualifier; never grade it.
export function auditPresentation(summary:string|null) {
  const raw=summary??"";
  const marker=raw.search(/CURRENT\s*→\s*COMPASS weekly:|\bWeekly(?: baseline)?:?\s+social\s/i);
  const narrative=marker>=0?raw.slice(0,marker).trim():raw.trim();
  const rowText=marker>=0?raw.slice(marker):"";
  const blog=rowText.match(/\bblogs?\s+(.*?)\s*(?:→|\bvs\b)\s*3\b/i)?.[1];
  const observed=blog && !/^unverified$|^unknown(?: count)?$/i.test(blog.trim())?compact(clean(blog),95):null;
  const dates=[...narrative.matchAll(/\b(30|60|90)\s*d(?:ays?)?\b\s*:?[ \t]*/gi)];
  const openerMarker=narrative.search(/\b(?:Call )?Opener\s*:/i);
  const opener=openerMarker>=0?compact(clean(narrative.slice(openerMarker).replace(/^(?:Call )?Opener\s*:/i,"").split(/\s+(?:Actual |Rankings,|Rank\/AI|Search\/maps\/AI|Google\/Bing\/maps|Dec30 public check|Outreach held)/i)[0]),250):null;
  const first=dates[0]?.index??(openerMarker>=0?openerMarker:narrative.length);
  const headline=compact(clean(narrative.slice(0,first)),280);
  const roadmap=dates.map((m,i)=>({day:m[1],text:compact(clean(narrative.slice((m.index??0)+m[0].length,dates[i+1]?.index??(openerMarker>=0?openerMarker:narrative.length))),190)})).filter(x=>x.text);
  return {headline,roadmap,opener,blogObservation:observed};
}

// Blank count and source mean unverified. A source alone or count alone is
// insufficient. Inputs are explicit administrator observations, not derived
// from legacy narratives or public search snippets.
export function readCadenceFields(form:FormData,asOf:string,auditDate:string|null):
  {evidence:CadenceEvidence}|{error:string} {
  const field=(k:string)=>{const v=form.get(k);return typeof v==="string"?v.trim():"";};
  const start=field("cadence_start"),end=field("cadence_end");
  const evidence:CadenceEvidence={};
  for(const c of channels){
    const n=field("cadence_"+c.id+"_count"),source=field("cadence_"+c.id+"_source");
    if(!n&&!source)continue;
    if(!/^\d+$/.test(n)||!source) return {error:c.label+": provide an actual nonnegative unique count and supporting source, or leave both blank."};
    const e:VerifiedCadenceEvidence={count:Number(n),start,end,source,complete:true};
    if(!valid(e,asOf)||!auditDate||!(day(end)<day(auditDate)))return {error:c.label+": verify a completed 28-day window, a valid source, and an audit date after the window."};
    evidence[c.id]=e;
  }
  return {evidence};
}

export const websiteChecks=[
  ["clarity","Service and market clarity"], ["visual","Desktop design and brand"],
  ["navigation","Navigation and sampled routes"], ["services","Core service detail"],
  ["localProof","Local proof"], ["trust","Public trust"],
  ["metadata","Title, meta and canonical"], ["semantics","Semantics and basic accessibility"],
  ["conversion","Visible lead path"], ["freshness","Current useful content"],
] as const;
type WebsiteCriterion=typeof websiteChecks[number][0];
export type PublicWebsiteReview={asOf:string;source:string;scope:string;scores:Record<WebsiteCriterion,number>};
export function websiteGrade(review:PublicWebsiteReview|null|undefined,asOf:string){
  if(!review||!Number.isFinite(day(review.asOf))||!(day(review.asOf)<=day(asOf))||typeof review.scope!=="string"||!review.scope.trim()||review.scope.length>1000||!validLink(review.source)||!review.scores||Object.keys(review.scores).length!==10)return null;
  const values=websiteChecks.map(([k])=>review.scores[k]);if(values.some(n=>!Number.isInteger(n)||n<0||n>10))return null;
  const score=values.reduce((sum,n)=>sum+n,0);return {score,grade:gradeBand(score)};
}
function validLink(source:string){try{const u=new URL(source);return source.length<=2048&&/^https?:\/\/[a-zA-Z0-9][a-zA-Z0-9.-]*([/?#][^\s]*)?$/.test(source)&&u.hostname.includes(".")&&!u.username&&!u.password&&!u.port;}catch{return false;}}
export function readPublicWebsiteFields(form:FormData,asOf:string,auditDate:string|null):{review:PublicWebsiteReview|null}|{error:string}{
 const text=(k:string)=>{const v=form.get(k);return typeof v==="string"?v.trim():"";};
 const source=text("website_review_source"),scope=text("website_review_scope"),date=text("website_review_asof"),inputs=websiteChecks.map(([k])=>text("website_review_"+k));
 if(!source&&!scope&&!date&&inputs.every(x=>!x))return {review:null};
 if(inputs.some(x=>!/^\d{1,2}$/.test(x)||Number(x)>10)||!auditDate||!(day(date)<=day(auditDate)))return {error:"Website review needs all ten 0–10 public checks, a dated source and review scope (leave all fields empty when not assessed)."};
 const review={asOf:date,source,scope,scores:Object.fromEntries(websiteChecks.map(([k],i)=>[k,Number(inputs[i])])) as PublicWebsiteReview["scores"]};
 return websiteGrade(review,asOf)?{review}:{error:"Website review requires a valid public source, date and review scope."};
}
