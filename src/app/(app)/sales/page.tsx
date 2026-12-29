
import Link from "next/link";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { isSalesStage, salesStages, salesStageNames, salesStageColors, architectStatusNames, money } from "@/lib/compass-sales";

export const dynamic = "force-dynamic";
const pageSize=50;

export default async function CompassSalesPage({searchParams}:{
  searchParams:Promise<{stage?:string;q?:string;page?:string;added?:string}>;
}) {
  const db=await salesAdminClient();
  const filters=await searchParams;
  const added=Math.max(0,Math.min(20,Number.parseInt(filters.added??"0",10)||0));
  const stage=filters.stage && isSalesStage(filters.stage) ? filters.stage : "";
  // Search uses a single bounded filter, not PostgREST's free-form OR syntax.
  const term=(filters.q??"").trim().slice(0,100).replace(/[%_*\\]/g,"");
  const page=Math.max(1,Math.min(10000,Number.parseInt(filters.page??"1",10)||1));
  let query=db.from("compass_sales_prospects").select("id,name,industry,city,state,stage,fit_score,conflict_status,architect_status,next_owner,next_action,due_on,suppressed_at,deal_value_cents",{count:"exact"});
  if(stage)query=query.eq("stage",stage);
  if(term)query=query.ilike("search_text","%"+term+"%");
  const [result,stageCounts]=await Promise.all([
    query.order("updated_at",{ascending:false}).order("id").range((page-1)*pageSize,page*pageSize-1),
    Promise.all(salesStages.map(async s=>{
      const count=await db.from("compass_sales_prospects").select("id",{count:"exact",head:true}).eq("stage",s);
      return [s,count.error?null:count.count] as const;
    })),
  ]);
  const counts=new Map(stageCounts);
  const allCount=stageCounts.some(([,count])=>count===null)?null:stageCounts.reduce((sum,[,count])=>sum+(count??0),0);
  const url=(nextStage:string,nextPage=1)=>{const q=new URLSearchParams();if(nextStage)q.set("stage",nextStage);if(term)q.set("q",term);if(nextPage>1)q.set("page",String(nextPage));return "/sales"+(q.size?"?"+q:"");};
  return <div className="space-y-5" data-wide-page data-compass-sales>
    <section className="overflow-hidden rounded-2xl bg-navy-900 p-5 text-white shadow-float sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[.18em] text-orange-300">Compass Command · Scout</p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight">Compass Sales</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-200">Research, qualify and track business-development opportunities in one place. This admin-only workspace is separate from client inquiries and never sends outreach.</p>
        </div>
        <div className="flex flex-wrap gap-2"><Link href="/connect-agency" className="rounded-xl border border-blue-300 bg-blue-100 px-5 py-3.5 text-base font-bold text-[#112847] hover:bg-white focus-visible:ring-2 focus-visible:ring-orange-300">Compass Connect</Link><Link href="/sales/import" className="rounded-xl border border-slate-400 px-5 py-3.5 text-base font-semibold text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-orange-300">Import batch</Link><Link href="/sales/new" className="shrink-0 rounded-xl bg-orange-400 px-5 py-3.5 text-base font-bold text-navy-900 hover:bg-orange-300 focus-visible:ring-2 focus-visible:ring-white">New prospect</Link></div>
      </div>
      <p className="mt-4 text-xs text-slate-300">Research target: 10–20 per weekday · qualify at 80+ with conflicts checked · approval before outreach</p>
    </section>
    {added>0 && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">Added {added} discovered prospects. No outreach was sent.</p>}
    <section className="surface space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-heading text-lg font-semibold text-navy-900">Pipeline at a glance</h2><p className="text-sm text-muted-foreground">Choose a stage to see the real records in it.</p></div><Link href={url("qualified")} className="rounded-xl border border-indigo-300 bg-indigo-100 px-4 py-3 text-sm font-bold text-indigo-950 hover:bg-indigo-200 focus-visible:ring-2 focus-visible:ring-indigo-700">Review qualified prospects →</Link></div>
      <nav aria-label="Sales stage filters" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {[{value:"" as const,label:"All prospects",count:allCount,color:"bg-slate-100 text-slate-950 border-slate-300"},...salesStages.map(s=>({value:s,label:salesStageNames[s],count:counts.get(s)??null,color:salesStageColors[s]}))].map(s=>
          <Link key={s.value||"all"} href={url(s.value)} aria-current={s.value===stage?"page":undefined}
            className={"flex min-h-24 min-w-0 flex-col justify-center rounded-xl border p-3 transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-navy-900 "+s.color+(s.value===stage?" ring-2 ring-navy-900 ring-offset-1":"")}>
            <span className="text-sm font-bold leading-tight">{s.label}</span>
            <span className="mt-1 font-heading text-2xl font-semibold tabular-nums">{s.count===null?"—":s.count}</span>
            <span className="sr-only">{s.count===null?"count unavailable":"records"}{s.value===stage?", selected":""}</span>
          </Link>)}
      </nav>
      <form className="flex flex-wrap items-end gap-2" action="/sales">
        {stage&&<input type="hidden" name="stage" value={stage}/>}
        <label className="min-w-0 flex-1 space-y-1 text-xs font-medium"><span>Search prospects</span><input className="field min-h-11 w-full" name="q" defaultValue={term} maxLength={100} placeholder="Business, website, industry or market"/></label>
        <button className="min-h-11 rounded-xl border border-slate-300 px-4 py-2.5 text-base font-semibold" type="submit">Search</button>
      </form>
    </section>
    {result.error || result.count===null ? <p role="alert" className="surface p-4 text-sm text-red-700">Sales records unavailable. Refresh to retry; no empty count assumed.</p> :
      <section className="surface space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{stage?salesStageNames[stage]:"All prospects"}</h2><span className="text-xs text-muted-foreground">{result.count} matching records</span></div>
        {(result.data??[]).length===0&&<p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{result.count?"No records on this page. Go back a page.":"No prospects match. Add researched businesses; unknown scores stay blank."}</p>}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(result.data??[]).map(p=><Link href={"/sales/"+p.id} key={p.id} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-orange-400 hover:shadow-md focus-visible:ring-2 focus-visible:ring-orange-600">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={"rounded-lg border px-2.5 py-1.5 text-sm font-bold "+salesStageColors[p.stage]}>{salesStageNames[p.stage]}</span>
              <span className="text-xs font-semibold tabular-nums text-muted-foreground">{p.fit_score===null?"Fit unknown":p.fit_score+"/100"}</span>
            </div>
            <h3 className="mt-3 break-words text-lg font-bold text-navy-900">{p.name}</h3>
            <p className="mt-1 break-words text-sm text-muted-foreground">{p.industry} · {p.city}, {p.state}</p>
            <p className={"mt-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold "+(p.architect_status==="ready_for_sales"?"bg-violet-100 text-violet-950":"bg-slate-100 text-slate-700")}>Architect: {architectStatusNames[p.architect_status]}</p>
            {p.suppressed_at?<p className="mt-3 text-xs font-semibold text-red-800">Do not contact</p>:
              p.conflict_status!=="clear"?<p className="mt-3 text-xs font-semibold text-amber-800">{p.conflict_status==="blocked"?"Conflict blocked":"Conflict not checked"}</p>:null}
            <div className="mt-3 border-t pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Next · {p.next_owner}{p.due_on?" · "+p.due_on:""}</p>
              <p className="mt-1 break-words text-sm line-clamp-2">{p.next_action||"No open action"}</p>
              <p className="mt-2 text-xs text-muted-foreground">{money(p.deal_value_cents)}</p>
              <span className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-slate-100 px-3 text-sm font-semibold text-navy-900">View &amp; update →</span>
            </div>
          </Link>)}
        </div>
        <div className="flex flex-wrap justify-between gap-3 text-xs text-muted-foreground">
          <span>Page {page} · up to {pageSize} records</span>
          <div className="flex gap-3">{page>1&&<Link href={url(stage,page-1)} className="underline">Previous</Link>}
            {page*pageSize<result.count&&<Link href={url(stage,page+1)} className="underline">Next</Link>}</div>
        </div>
      </section>}
  </div>;
}
