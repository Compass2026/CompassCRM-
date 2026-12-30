import Link from "next/link";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { loadZeroDayProgress } from "@/lib/zero-day-progress-loader";
import type { ProgressRow } from "@/lib/zero-day-progress";
export const dynamic="force-dynamic";
const date=(v:string|null)=>v?.slice(0,10)??"Not recorded";
const grade=(g:ProgressRow["audit"]["baselineGrade"])=>g?g.score+"/100 · "+g.grade:"Not graded";
const signed=(n:number)=>n>0?"+"+n:String(n);
const box="min-w-0 rounded-xl border-2 border-sky-300 bg-sky-50 p-4";
const positive="min-w-0 rounded-xl border-2 border-emerald-500 bg-emerald-50 p-4";
const missing="min-w-0 rounded-xl border-2 border-orange-400 bg-orange-50 p-4";
const label="text-xs font-bold uppercase tracking-wide text-slate-700";
const strong="mt-1 break-words text-xl font-extrabold text-[#102B4E]";
function RankLink({r}:{r:ProgressRow}){return <Link className="inline-flex min-h-11 items-center rounded-xl border-2 border-sky-300 bg-sky-50 px-4 py-2 font-bold text-[#102B4E]" href={"/organic-rankings?"+new URLSearchParams({client:r.clientId,...(r.host?{site:r.host}:{})}).toString()}>Keyword detail →</Link>}
export default async function ZeroDayProgress(){
 // The exact same independent admin-only gate as the agency sales and audit
 // routes; no queries begin before this check. Client portal has no route/link.
 const db=await salesAdminClient();
 const {rows,error}=await loadZeroDayProgress(db,new Date().toISOString());
 const clients=new Set(rows?.map(r=>r.clientId));
 return <main data-wide-page className="space-y-5" data-zero-day-progress>
  <header className="rounded-3xl bg-[#102B4E] p-6 text-white">
   <p className="text-sm font-bold uppercase tracking-wide text-blue-100">Compass Zero Day Audit · Private agency master</p>
   <h1 className="mt-2 text-3xl font-extrabold text-white sm:text-4xl" style={{color:"#fff"}}>Zero Day → current progress</h1>
   <p className="mt-2 text-blue-100">Is your business pointing in the right direction? One current, read-only view of actual recorded evidence. No reconstructed baselines or invented results.</p>
  </header>
  {!rows?<section role="alert" className="surface p-5">{error}</section>:<>
   <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <div className={box}><p className={label}>Active / launching clients</p><p className="text-3xl font-extrabold">{clients.size}</p></div>
    <div className={box}><p className={label}>Site / brand scopes</p><p className="text-3xl font-extrabold">{rows.length}</p></div>
    <div className={rows.some(r=>r.audit.frozen)?positive:missing}><p className={label}>Frozen site-attributed baselines</p><p className="text-3xl font-extrabold">{rows.filter(r=>r.audit.frozen&&r.audit.baselineGrade).length}</p></div>
    <div className={positive}><p className={label}>Approved keyword lists</p><p className="text-3xl font-extrabold">{rows.filter(r=>r.lists.approved!==null).length}</p></div>
   </div>
   <p className="surface p-4 text-sm"><b>What matters:</b> Keyword observations are not an audit grade. Visibility, website scores, analytics and conversion evidence have independent dates and scopes. Existing BHG brand sites never inherit a client-level grade. Map-tracking-only accounts remain labeled. Historic rank movement is inferred between comparable stored runs, not a Day Zero score.</p>
   {rows.map(r=><article className="surface space-y-3 p-4 sm:p-6" key={r.clientId+"|"+r.scopeId} data-progress-scope>
    <div className="flex flex-wrap items-start justify-between gap-3">
     <div className="min-w-0"><h2 className="break-words text-2xl font-extrabold text-[#102B4E]">{r.name}</h2><p className="break-words text-sm text-slate-600">{r.host??"Website unresolved"} · {r.status} · {r.serviceScope==="map_tracking"?"Map tracking only":"Full service"}</p></div>
     <span className={r.audit.frozen&&r.audit.baselineGrade?"rounded-xl border-2 border-emerald-500 bg-emerald-50 px-3 py-2 font-bold text-emerald-900":"rounded-xl border-2 border-orange-400 bg-orange-50 px-3 py-2 font-bold text-orange-900"}>{r.audit.frozen?(r.audit.baselineGrade?"Frozen snapshot":"Frozen client snapshot · site grade unavailable"):"Baseline required"}</span>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
     <div className={r.audit.gradeDelta!==null&&r.audit.gradeDelta>=0?positive:box}><p className={label}>Website grade · Zero Day to current</p><p className={strong}>{grade(r.audit.baselineGrade)} → {grade(r.audit.currentGrade)}</p><p className="text-sm">{r.audit.gradeDelta!==null?signed(r.audit.gradeDelta)+" points · matched source/scope":"No comparable grade movement"}</p><p className="text-xs text-slate-600">Frozen {date(r.audit.baselineDate)} · Latest {date(r.audit.currentDate)} · {r.audit.checked}/58 measured deep checks{r.scopeId?" · client-level grade not attributed to brand":""}</p></div>
     <div className={r.lists.approved!==null?positive:missing}><p className={label}>Canonical keyword coverage</p><p className={strong}>{r.lists.approved??"No approved list"}{r.lists.version?" · v"+r.lists.version:""}</p><p className="text-sm">{r.lists.tracked} actively tracked terms · original approved cohort {r.lists.original??"not established"}</p><p className="text-xs text-slate-600">{r.lists.retained!==null?r.lists.retained+" original retained · "+r.lists.added+" different/newly approved identities":"Expansion comparison unavailable"}{r.unmapped?" · "+r.unmapped+" client tracked terms unresolved":""}</p></div>
     <div className={r.organic.last?positive:missing}><p className={label}>Google organic · stored</p><p className={strong}>{r.organic.last?r.organic.terms+" terms checked":"No verified site-attributed evidence"}</p><p className="text-sm">{r.verifiedRows? r.top3+" top 3 · "+r.top10+" top 10 · "+r.verifiedRows+" verified keyword / market rows":"No verified latest position"} · {date(r.organic.last)}</p><p className="text-xs text-slate-600">{r.comparablePairs?r.improved+" improved · "+r.declined+" declined of "+r.comparablePairs+" prior-run comparisons (inferred)":"No comparable prior-run pairs"}</p></div>
     <div className={r.maps.last?positive:missing}><p className={label}>Google local map pack · stored</p><p className={strong}>{r.maps.last?r.maps.terms+" terms checked":"No verified site-attributed evidence"}</p><p className="text-sm">Latest {date(r.maps.last)} · coverage only, not grid rank</p></div>
    </div>
    <details className="rounded-xl border border-slate-300 p-4"><summary className="cursor-pointer font-bold">Search &amp; AI visibility · exact samples</summary><div className="mt-3 grid gap-2 sm:grid-cols-2">{r.audit.channels.map(c=><div className={c.result?box:missing} key={c.id}><p className="font-bold">{c.label}</p><p className="break-words text-sm">{c.result??"No stored audit evidence"}</p>{c.date&&<p className="break-words text-xs">{c.date} · {c.query} · {c.market} · {c.environment}{c.delta!==null?" · matched sample change "+signed(c.delta):""}</p>}</div>)}</div></details>
    <details className="rounded-xl border border-slate-300 p-4"><summary className="cursor-pointer font-bold">Website traffic &amp; conversion evidence</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">
     <div className={r.ga4?positive:missing}><p className={label}>GA4 website sessions · all channels</p><p className={strong}>{r.ga4?.value.toLocaleString("en-US")??"Unavailable"}</p><p className="text-sm">Complete month {r.ga4?.period??"—"} · latest stored period end {date(r.ga4Last)}</p><p className="mt-3 text-xs font-bold uppercase text-slate-700">GA4 website users (visitors)</p><p className={strong}>{r.ga4Visitors?.value.toLocaleString("en-US")??"Unavailable"}</p><p className="text-sm">Complete month {r.ga4Visitors?.period??"—"} · measured users, not distinct real people</p></div>
     <div className={r.gsc?positive:missing}><p className={label}>Search Console clicks</p><p className={strong}>{r.gsc?.value.toLocaleString("en-US")??"Unavailable"}</p><p className="text-sm">Complete month {r.gsc?.period??"—"} · latest stored period end {date(r.gscLast)}</p></div>
     <div className={r.leadReceipts!==null?positive:missing}><p className={label}>Accepted website inquiry receipts · trailing 28 days</p><p className={strong}>{r.leadReceipts??"No verified count"}</p><p className="text-sm">{r.sourceConnected?"Mapped form source enabled":"No enabled matched form source"} · last matched receipt {date(r.lastLead)}</p><p className="text-xs">Deduplicated by source and submission; site source and page host agree. Not unique people or confirmed real-world outcomes.</p></div>
     <div className={missing}><p className={label}>Conversion rate · appointments/orders · key events</p><p className={strong}>Not established</p><p className="text-sm">Matched windows, verified coverage and distinct accepted real leads/appointments/orders not yet established. GA4 key-event totals are separately unavailable; no rate inferred.</p></div>
    </div></details>
    <div className="rounded-xl border-2 border-orange-400 bg-orange-50 p-4"><p className="font-bold text-orange-900">Next action · Architect / Beacon</p><p className="break-words text-sm">{r.gap}</p></div>
    <div className="flex flex-wrap gap-3"><Link className="inline-flex min-h-11 items-center rounded-xl border-2 border-sky-300 bg-sky-50 px-4 py-2 font-bold" href={"/clients/"+r.clientId+"/visibility-audit"}>Open Zero Day Audit →</Link><RankLink r={r}/><Link className="inline-flex min-h-11 items-center rounded-xl border-2 border-sky-300 bg-sky-50 px-4 py-2 font-bold" href={"/clients/"+r.clientId+"/growth/report"}>Growth report →</Link></div>
   </article>)}
   {!rows.length&&<p className="surface p-4">No active or launching full-service or map-tracking clients.</p>}
  </>}
 </main>;
}
