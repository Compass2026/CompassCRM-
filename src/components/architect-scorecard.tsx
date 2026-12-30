import { architectStatusNames,validPublicUrl,type CompassSalesProspect } from "@/lib/compass-sales";
import type {ClientDelivery} from "@/lib/client-visibility-audit";
import { auditPresentation,cadenceGrade,websiteGrade,gradeBand,type CadenceEvidence, type PublicWebsiteReview } from "@/lib/architect-scorecard";

const bands = [
  ["A","90–100","border-2 border-emerald-500 bg-emerald-100 text-emerald-900"],
  ["B","80–89","border-2 border-sky-400 bg-sky-100 text-sky-950"],
  ["C","70–79","border-2 border-amber-400 bg-amber-100 text-amber-950"],
  ["D","60–69","border-2 border-orange-500 bg-orange-100 text-orange-950"],
  ["F","0–59","border-2 border-rose-400 bg-rose-100 text-rose-950"],
] as const;
const rowClass="grid gap-2 rounded-xl border border-slate-200 bg-white p-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)] md:items-center";
const positive="rounded-lg border-2 border-emerald-500 bg-emerald-100 p-2.5 text-emerald-950";
const currentTone=(score:number|null)=>score===null?"rounded-lg border-2 border-slate-400 bg-slate-100 p-2.5 text-slate-700":score>=80?"rounded-lg border-2 border-emerald-400 bg-emerald-50 p-2.5 text-emerald-950":"rounded-lg border-2 border-orange-400 bg-orange-50 p-2.5 text-orange-950";
const websiteAreas: {label:string; keys:(keyof PublicWebsiteReview["scores"])[]; promise:string; detail:string}[] = [
  {label:"Brand & design",keys:["visual","clarity"],promise:"Professional brand",detail:"Clear positioning and consistent visual identity"},
  {label:"Website content & UX",keys:["navigation","services","freshness"],promise:"Clear, useful pages",detail:"Service content, navigation and weekly growth"},
  {label:"Local trust",keys:["localProof","trust"],promise:"Build authority",detail:"Local proof, testimonials and review strategy"},
  {label:"Technical SEO",keys:["metadata","semantics"],promise:"Search-ready",detail:"Metadata, accessibility and technical QA"},
];
function ComparisonRow({label,current,detail,target,targetDetail,score=null}:{label:string;current:string;detail:string;target:string;targetDetail:string;score?:number|null}){
 return <article data-comparison-row className={rowClass}>
  <h3 className="text-lg font-bold text-navy-900">{label}</h3>
  <div className={currentTone(score)}><p className="text-xs font-bold uppercase md:hidden">Current</p><p className="text-xl font-extrabold break-words">{current}</p><p className="text-sm">{detail}</p></div>
  <div className={positive}><p className="text-xs font-bold uppercase md:hidden">With Compass</p><p className="text-xl font-extrabold break-words">{target}</p><p className="text-sm">{targetDetail}</p></div>
 </article>;
}
export function ArchitectScorecard({prospect:p,asOf,evidence={},clientDelivery}:{prospect:Pick<CompassSalesProspect,"architect_date"|"architect_evidence_url"|"architect_result_url"|"architect_status"|"architect_summary"|"architect_website_review">;asOf:string;evidence?:CadenceEvidence;clientDelivery?:ClientDelivery}) {
  const result=cadenceGrade(evidence,asOf);
  const info=auditPresentation(p.architect_summary);
  const siteGrade=websiteGrade(p.architect_website_review,asOf);
  return <section aria-labelledby="architect-scorecard-heading" className="surface min-w-0 space-y-5 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-bold uppercase tracking-wider text-sky-800">Compass Zero Day Audit · Architect</p>
        <p className="mt-1 text-base font-bold text-navy-900">Is your business pointing in the right direction?</p>
        <h2 id="architect-scorecard-heading" className="mt-1 text-2xl font-bold text-navy-900 sm:text-3xl">Current footprint vs. Compass</h2>
        <p className="mt-1 text-sm text-muted-foreground">Checked {p.architect_date??"Not yet"} · {architectStatusNames[p.architect_status]} · {clientDelivery?"private client audit":"private research"}</p>
      </div>
      <div className="rounded-2xl bg-navy-900 px-5 py-4 text-white">
        <p className="text-xs font-bold uppercase tracking-wider text-sky-200">{clientDelivery?"Delivery receipts":"Publishing grade"}</p>
        <p className="mt-1 text-2xl font-bold">{clientDelivery?"Not graded":result.grade===null?"Not graded":result.grade+" · "+result.score+"/100"}</p>
        <p className="mt-1 text-sm text-sky-100">{clientDelivery?"28 complete Central days · recorded receipts only":result.coverage+"/4 full counts verified"}</p>
      </div>
    </div>
    <div aria-label="Current digital footprint vs. Compass standard" className="space-y-2">
      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)] gap-3 px-3 text-xs font-bold uppercase text-muted-foreground md:grid"><span>Area</span><span>Current</span><span>With Compass</span></div>
      <ComparisonRow label="Website" current={siteGrade?siteGrade.score+"/100 · "+siteGrade.grade:"Not graded"}
        detail={siteGrade?"Sampled public site · "+p.architect_website_review?.asOf:"Ten public checks need evidence"}
        score={siteGrade?.score??null} target="90+ · A" targetDetail="Full release quality target, not a guarantee."/>
      {websiteAreas.map(area=>{
        const values=siteGrade?area.keys.map(key=>p.architect_website_review!.scores[key]):null;
        const score=values?Math.round(values.reduce((sum,n)=>sum+n,0)/(values.length*10)*100):null;
        return <ComparisonRow key={area.label} label={area.label} current={values?values.reduce((sum,n)=>sum+n,0)+"/"+values.length*10:"Unverified"} detail={values?"Sampled website checks":"No complete sample verified"} score={score} target={area.promise} targetDetail={area.detail}/>;
      })}
      {result.rows.map((r)=>{
        const delivery=clientDelivery?.rows[r.id];
        const pct=r.evidence?Math.floor(100*Math.min(r.evidence.count/r.target,1)):null;
        return <article key={r.id} data-comparison-row className={rowClass}>
          <h3 className="text-lg font-bold text-navy-900">{r.label}</h3>
          <div className={currentTone(pct)}> 
            <p className="text-xs font-bold uppercase text-muted-foreground">Current{clientDelivery?" · receipt records":r.id==="social"?" · consistency grade":""}</p>
            <p className="mt-1 break-words text-xl font-extrabold">{delivery?(delivery.count===null?"Unverified":delivery.count+" recorded / 28 days"):r.evidence?(r.id==="social"?pct+"/100 · "+gradeBand(pct!):r.evidence.count+" / 28 days"):r.id==="social"?"Not graded":"Unverified"}</p>
            {delivery?<p className="text-xs text-muted-foreground">{delivery.detail} {clientDelivery?.start} to {clientDelivery?.end}{delivery.source&&<> · <a href={delivery.source} className="underline">Client receipt records</a></>}</p>:r.evidence?<p className="text-xs text-muted-foreground">{r.id==="social"?r.evidence.count+" posts / 28 days · ":""}<a href={r.evidence.source} target="_blank" rel="noreferrer" className="underline">Verified source</a> · {r.evidence.start} to {r.evidence.end}</p>:r.id==="blog"&&info.blogObservation?<p className="text-xs text-muted-foreground">{info.blogObservation} (public note, not a verified full count)</p>:<p className="text-xs text-muted-foreground">No complete publishing count established</p>}
          </div>
          <div className={positive}>
            <p className="text-xs font-bold uppercase">Compass / week</p><p className="mt-1 text-2xl font-extrabold tabular-nums">{r.weekly} / week</p><p className="text-sm">{r.detail}</p>
          </div>
        </article>;
      })}
      <ComparisonRow label="Google & Bing rankings" current="Unverified" detail="Rank requires dated, location-specific search evidence." target="Core 50 keywords" targetDetail="Baseline rankings, competitor gaps and progress tracking."/>
      <ComparisonRow label="AI search visibility" current="Unverified" detail="Actual AI answers and citations must be observed." target="AI visibility tracking" targetDetail="ChatGPT, Claude and Grok where measurable."/>
      <ComparisonRow label="Lead capture & CRM" current={siteGrade?p.architect_website_review!.scores.conversion+"/10 visible lead path":"Unverified"} detail={siteGrade?"Public path assessed; delivery and follow-up not verified.":"Actual capture and response need verification."} score={siteGrade?p.architect_website_review!.scores.conversion*10:null} target="Compass Connect" targetDetail="Track lead sources, calls, inquiries, follow-up and accountability."/>
    </div>
    {siteGrade&&<details className="rounded-xl border p-4"><summary className="cursor-pointer font-bold text-sky-900">Website grade evidence and scope</summary><p className="mt-2 whitespace-pre-wrap break-words text-sm">{p.architect_website_review?.scope}</p>{p.architect_website_review?.source&&validPublicUrl(p.architect_website_review.source)&&<a className="mt-2 block text-sm underline" target="_blank" rel="noreferrer" href={p.architect_website_review.source}>Public review source ↗</a>}</details>}
    {info.headline&&<div className="rounded-2xl bg-orange-50 p-4"><h3 className="text-base font-bold text-orange-950">Top opportunity</h3><p className="mt-1 text-base leading-relaxed text-navy-900">{info.headline}</p></div>}
    {info.roadmap.length>0&&<div className="grid gap-3 md:grid-cols-3">{info.roadmap.map((x,i)=><article key={x.day+"-"+i} className="rounded-xl border border-slate-200 p-4"><h3 className="text-base font-bold text-sky-950">{x.day}-day plan</h3><p className="mt-2 break-words text-sm text-navy-900">{x.text}</p></article>)}</div>}
    {!clientDelivery&&info.opener&&<div className="rounded-xl bg-sky-50 p-4"><h3 className="font-bold text-sky-950">Sales conversation</h3><p className="mt-1 text-base text-navy-900">{info.opener}</p></div>}
    <div className="rounded-xl border p-4">
      <h3 className="text-base font-bold text-navy-900">Clear 100-point scale</h3>
      <p className="mt-1 text-sm text-muted-foreground">Website: ten public checks at 10 points each; the four website detail rows reuse those checks (not extra points). Green indicates a strong observation or a Compass commitment, not a guaranteed outcome. Social: actual verified unique posts ÷ 20 per 28 days, capped at 100. Overall publishing: 25 per channel, all four complete counts required.</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">{bands.map(([g,r,style])=><div key={g} className={"rounded-xl p-2 text-center font-bold "+style}><span className="text-lg">{g}</span> <span className="text-sm">{r}</span></div>)}</div>
      <p className="mt-2 text-xs text-muted-foreground">Website grade is a public sample, not full release QA. Publishing activity is not an SEO ranking, content-quality or revenue grade. {clientDelivery?"Standard weekly targets are comparisons only, not client-specific service entitlements. CRM receipts are not a complete public activity count or grade.":"Scout fit score is separate; no outreach approval."}</p>
    </div>
    <details className="rounded-xl border p-4">
      <summary className="cursor-pointer text-sm font-bold text-sky-900">Read complete audit, raw findings and sources</summary>
      <p className="mt-3 whitespace-pre-wrap break-words text-sm text-navy-900">{p.architect_summary??"No audit yet."}</p>
      <div className="mt-3 flex flex-wrap gap-3">{p.architect_result_url&&validPublicUrl(p.architect_result_url)&&<a href={p.architect_result_url} target="_blank" rel="noreferrer" className="rounded-xl border px-3 py-2 text-sm font-bold text-sky-900">Open internal audit result ↗</a>}{p.architect_evidence_url&&validPublicUrl(p.architect_evidence_url)&&<a href={p.architect_evidence_url} target="_blank" rel="noreferrer" className="rounded-xl border px-3 py-2 text-sm font-bold text-sky-900">Supporting evidence ↗</a>}</div>
    </details>
  </section>;
}
