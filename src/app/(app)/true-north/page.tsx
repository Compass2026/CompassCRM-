import Link from "next/link";
import {salesAdminClient} from "@/lib/compass-sales-server";
import {loadTrueNorth} from "@/lib/true-north-loader";
import {centralDate} from "@/lib/compass-sales";
import {SOURCES,STATUSES,displayState,keysFor,matchingOnboarding,type Review,type SourceKey} from "@/lib/true-north-readiness";
import {ReviewForm} from "@/components/true-north/review-form";
export const dynamic="force-dynamic";
const doc="https://docs.google.com/document/d/1jDp2QEYiClGhukk-iN_WiFMwmUKkLIF8t7ypxmRcNHg/edit";
const colors={verified:"bg-emerald-100 text-emerald-900",not_applicable:"bg-slate-100 text-slate-600",unreviewed:"bg-slate-100 text-slate-800",missing:"bg-red-100 text-red-900",blocked:"bg-red-100 text-red-900",requested:"bg-amber-100 text-amber-900",partial:"bg-amber-100 text-amber-900",stale:"bg-amber-100 text-amber-900"};
const label=(s:keyof typeof colors)=>s==="stale"?"Stale · recheck":STATUSES[s];
export default async function TrueNorthReadiness(){
 const db=await salesAdminClient();
 const today=centralDate(new Date());
 let data:Awaited<ReturnType<typeof loadTrueNorth>>|null=null;
 try{data=await loadTrueNorth(db);}catch{/* fail closed on incomplete reads */}
 return <main data-wide-page className="space-y-5">
  <header className="rounded-3xl bg-[#102B4E] p-6 text-white"><p className="text-sm font-bold uppercase tracking-wide text-blue-100">Compass True North · Internal reporting readiness</p><h1 className="mt-2 text-3xl font-extrabold text-white sm:text-4xl" style={{color:"#fff"}}>Are we ready to measure growth?</h1><p className="mt-2 text-blue-100">One client, one source checklist. Evidence, verified access, baseline, next action.</p></header>
  <div className="flex flex-wrap gap-3"><Link className="surface px-4 py-2 font-bold" href="/zero-day-progress">Zero Day progress →</Link><a href={doc} target="_blank" rel="noreferrer" className="surface px-4 py-2 font-bold">Measurement SOP &amp; progress log →</a><Link href="/connect-internal" className="surface px-4 py-2 font-bold">Compass internal workspace →</Link></div>
  {!data?<p role="alert" className="surface p-4">Checklist could not be loaded completely. Refresh after the readiness migration is available. No missing data was marked complete.</p>:<>
   <div className="grid gap-3 sm:grid-cols-3"><div className="surface p-4"><p>Active / launching full-service clients</p><b className="text-3xl">{data.length}</b></div><div className="surface p-4"><p>GA4 parent-level stored evidence</p><b className="text-3xl">{data.filter(x=>x.signals.ga4).length}/{data.length}</b></div><div className="surface p-4"><p>Enabled inquiry source coverage</p><b className="text-3xl">{data.filter(x=>x.signals.intake>0).length}/{data.length}</b></div></div>
   <p className="surface p-4 text-sm">Stored parent evidence below is a signal, not an account access test, and never signs off a brand/site/location. Current review status and stale evidence are separate. Existing Onboarding, Access and Citations records remain authoritative; paused, offboarded and internal tenants are not enrolled. Held projects stay held; a CRM launching label is not an authorization to restart.</p>
   {data.map(({client,scopes,reviews,signals,onboarding})=>{
    const find=(scope:typeof scopes[number],source:SourceKey)=>reviews.find(r=>r.scope_kind===scope.kind&&r.scope_id===scope.id&&r.source_key===source);
    const boxes=scopes.flatMap(scope=>keysFor(scope).map(source=>({scope,source,review:find(scope,source)})));
    const state=(b:typeof boxes[number])=>displayState(b.review,b.source,today,b.scope.unresolved);
    const applicable=boxes.filter(b=>state(b)!=="not_applicable"),verified=applicable.filter(b=>state(b)==="verified").length;
    const next=boxes.find(b=>state(b)!=="verified"&&state(b)!=="not_applicable");
    return <article key={client.id} className="surface p-4 sm:p-6">
      <details><summary className="cursor-pointer">
       <div className="inline-flex w-[calc(100%-24px)] flex-wrap items-center justify-between gap-2"><div><h2 className="inline text-xl font-extrabold text-[#102B4E]">{client.name}</h2><p className="text-xs text-slate-600">{client.status} · {boxes.length} source checks</p></div><span className="rounded-xl bg-sky-50 px-3 py-2 font-bold">{verified}/{applicable.length} current verified</span></div>
       <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">{Object.entries(signals).map(([k,v])=><div key={k} className="rounded-lg border p-2"><b>{SOURCES[k as SourceKey].label}</b><div>{k==="intake"?(v+" enabled (not leads)"):v??"No stored record"}</div></div>)}</div>
       <p className="mt-2 text-sm"><b>Next action:</b> {next?.review?.next_action??(next?"Review "+SOURCES[next.source].label+" · "+next.scope.label:"No outstanding reviewed source")}</p>
      </summary>
      <div className="mt-4 flex flex-wrap gap-2"><Link className="text-blue-700 underline" href={"/clients/"+client.id+"/onboarding"}>Onboarding checklist &amp; access evidence</Link><Link className="text-blue-700 underline" href={"/clients/"+client.id}>Client overview →</Link></div>
      {scopes.map(scope=><section key={scope.kind+scope.id+scope.group} className="mt-5 space-y-2"><h3 className="text-lg font-bold break-words">{scope.label}</h3>{keysFor(scope).map(source=>{
       const review=find(scope,source),s=displayState(review,source,today,scope.unresolved);
       return <details className="rounded-xl border p-3" key={source}><summary className="cursor-pointer"><span className="font-bold">{SOURCES[source].label}</span> <span className={"rounded-full px-2 py-1 text-xs font-semibold whitespace-nowrap inline-flex "+colors[s]}>{label(s)}</span><span className="block text-xs text-slate-600">{SOURCES[source].owner} · Data through {review?.data_through??"unknown"} · Reviewed {review?.recorded_at.slice(0,10)??"never"}</span>{review?.next_action&&<span className="block text-sm">{review.next_action}</span>}</summary>
        {matchingOnboarding(scope,source,onboarding).map(o=><p className="my-1 text-xs" key={o.item_key}>Onboarding: {o.title} · {o.status} · {o.last_verified_at?.slice(0,10)??"no dated sign-off"}</p>)}<p className="my-2 text-sm"><Link className="text-blue-700 underline" href={"/clients/"+client.id+"/"+SOURCES[source].route}>Open existing source evidence →</Link></p><ReviewForm key={(review?.revision??0)+":"+source} clientId={client.id} scope={scope} source={source} review={review as Review|undefined}/></details>;
      })}</section>)}
      </details>
    </article>;
   })}
  </>}
 </main>;
}
