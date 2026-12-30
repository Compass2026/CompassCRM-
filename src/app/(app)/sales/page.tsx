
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
    <section className="game-hero" data-game-view="sales">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="game-eyebrow">Compass Command · Scout</p>
          <h1 className="mt-2">Compass Sales</h1>
          <p className="game-hero-copy mt-2 max-w-2xl">Research, qualify and track business-development opportunities in one place. This admin-only workspace is separate from client inquiries and never sends outreach.</p>
        </div>
        <div className="flex flex-wrap gap-2"><Link href="/connect-agency" className="game-action game-action-dark">Compass Connect</Link><Link href="/sales/import" className="game-action game-action-ghost">Import batch</Link><Link href="/sales/new" className="game-action game-action-primary">New prospect</Link></div>
      </div>
      <p className="mt-4 text-xs text-slate-300">Research target: 30–35 per weekday · 15 Wichita + 15 western St. Louis, up to 5 additional · qualify at 80+ with conflicts checked · approval before outreach</p>
    </section>
    {added>0 && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">Added {added} discovered prospects. No outreach was sent.</p>}
    <section className="game-section space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="game-section-title">Pipeline at a glance</h2><p className="text-sm text-muted-foreground">Choose a stage to see the real records in it.</p></div><Link href={url("qualified")} className="game-action">Review qualified prospects →</Link></div>
      <nav aria-label="Sales stage filters" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {[{value:"" as const,label:"All prospects",count:allCount,color:"bg-slate-100 text-slate-950 border-slate-300"},...salesStages.map(s=>({value:s,label:salesStageNames[s],count:counts.get(s)??null,color:salesStageColors[s]}))].map(s=>
          <Link key={s.value||"all"} href={url(s.value)} aria-current={s.value===stage?"page":undefined}
            className={"game-stage flex min-w-0 flex-col justify-center border focus-visible:ring-2 focus-visible:ring-navy-900 "+s.color}>
            <span className="text-sm font-bold leading-tight">{s.label}</span>
            <span className="game-stage-number mt-1 tabular-nums">{s.count===null?"—":s.count}</span>
            <span className="sr-only">{s.count===null?"count unavailable":"records"}{s.value===stage?", selected":""}</span>
          </Link>)}
      </nav>
      <form className="flex flex-wrap items-end gap-2" action="/sales">
        {stage&&<input type="hidden" name="stage" value={stage}/>}
        <label className="min-w-0 flex-1 space-y-1 text-xs font-medium"><span>Search prospects</span><input className="field min-h-11 w-full" name="q" defaultValue={term} maxLength={100} placeholder="Business, website, industry or market"/></label>
        <button className="game-action" type="submit">Search</button>
      </form>
    </section>
    {result.error || result.count===null ? <p role="alert" className="surface p-4 text-sm text-red-700">Sales records unavailable. Refresh to retry; no empty count assumed.</p> :
      <section className="game-section space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="game-section-title">{stage?salesStageNames[stage]:"All prospects"}</h2><span className="text-xs text-muted-foreground">{result.count} matching records</span></div>
        {(result.data??[]).length===0&&<p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{result.count?"No records on this page. Go back a page.":"No prospects match. Add researched businesses; unknown scores stay blank."}</p>}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(result.data??[]).map(p=><Link href={"/sales/"+p.id} key={p.id} className="game-card min-w-0 p-5 focus-visible:ring-2 focus-visible:ring-orange-600">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={"rounded-lg border px-2.5 py-1.5 text-sm font-bold "+salesStageColors[p.stage]}>{salesStageNames[p.stage]}</span>
              <span className="text-xs font-semibold tabular-nums text-muted-foreground">{p.fit_score===null?"Fit unknown":p.fit_score+"/100"}</span>
            </div>
            <h3 className="game-card-title mt-3 break-words">{p.name}</h3>
            <p className="mt-1 break-words text-sm text-muted-foreground">{p.industry} · {p.city}, {p.state}</p>
            <p className={"mt-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold "+(p.architect_status==="ready_for_sales"?"bg-violet-100 text-violet-950":"bg-slate-100 text-slate-700")}>Architect: {architectStatusNames[p.architect_status]}</p>
            {p.suppressed_at?<p className="mt-3 text-xs font-semibold text-red-800">Do not contact</p>:
              p.conflict_status!=="clear"?<p className="mt-3 text-xs font-semibold text-amber-800">{p.conflict_status==="blocked"?"Conflict blocked":"Conflict not checked"}</p>:null}
            <div className="mt-3 border-t pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Next · {p.next_owner}{p.due_on?" · "+p.due_on:""}</p>
              <p className="mt-1 break-words text-sm line-clamp-2">{p.next_action||"No open action"}</p>
              <p className="mt-2 text-xs text-muted-foreground">{money(p.deal_value_cents)}</p>
              <span className="game-action mt-4">View &amp; update →</span>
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
