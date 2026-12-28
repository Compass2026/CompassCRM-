
import Link from "next/link";
import { notFound } from "next/navigation";
import { salesAdminClient } from "@/lib/compass-sales-server";
import { centralDate,salesStageNames,salesStageColors,architectStatusNames,validPublicUrl } from "@/lib/compass-sales";
import { SalesProspectForm } from "@/components/sales-prospect-form";
import { SalesPipelineStepper } from "@/components/sales-pipeline-stepper";
import { isUuid } from "@/lib/tasks";

export const dynamic = "force-dynamic";
const time = (value:string) => new Date(value).toLocaleString("en-US",{timeZone:"America/Chicago"});

export default async function SalesProspectPage({params,searchParams}:{
  params:Promise<{id:string}>; searchParams:Promise<{saved?:string;hist?:string}>;
}) {
  const db=await salesAdminClient();
  const {id}=await params;
  if(!isUuid(id)) notFound();
  const flash=await searchParams;
  const historyPage=Math.max(1,Math.min(10000,Number.parseInt(flash.hist??"1",10)||1));
  const [prospect,history,team,firstLoss]=await Promise.all([
    db.from("compass_sales_prospects").select("*").eq("id",id).maybeSingle(),
    db.from("compass_sales_history").select("revision,actor_id,recorded_at,event_kind,from_stage,to_stage,change_note,snapshot",{count:"exact"})
      .eq("prospect_id",id).order("revision",{ascending:false}).range((historyPage-1)*25,historyPage*25-1),
    db.from("team_members").select("name,auth_user_id"),
    // Loss is terminal and the first recorded transition identifies the last
    // reached stage, even when other history is paginated or newer notes exist.
    db.from("compass_sales_history").select("from_stage,revision").eq("prospect_id",id).eq("to_stage","lost")
      .order("revision",{ascending:true}).limit(1).maybeSingle(),
  ]);
  if (prospect.error) return <p role="alert" className="surface p-4 text-red-700">Prospect could not be read. Refresh to retry.</p>;
  const p=prospect.data;
  if(!p) notFound();
  const lastBeforeLoss=p.stage==="lost" && !firstLoss.error && firstLoss.data && firstLoss.data.revision<=p.revision ? firstLoss.data.from_stage : null;
  const names=new Map((team.data??[]).map(member=>[member.auth_user_id,member.name]));
  const source={href:p.website_url, label:"Website"};
  return <div className="space-y-5" data-wide-page>
    <Link href="/sales" className="text-sm font-medium text-muted-foreground hover:underline">← Compass Sales</Link>
    <header className="surface space-y-3 p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>Scout research record</span><span>·</span><span>Revision {p.revision}</span></div>
      <h1 className="break-words page-title">{p.name}</h1>
      <p className="break-words text-sm text-muted-foreground">{p.industry} · {p.city}, {p.state}</p>
      <div className="flex flex-wrap gap-2">
        <span className={"rounded-xl border px-4 py-2 text-sm font-bold "+salesStageColors[p.stage]}>{salesStageNames[p.stage]}</span>
        {p.suppressed_at && <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-900">Do not contact</span>}
        {source.href && validPublicUrl(source.href) && <a href={source.href} target="_blank" rel="noreferrer" className="rounded-full border px-3 py-1 text-xs font-medium underline">{source.label}</a>}
      </div>
      <SalesPipelineStepper stage={p.stage} lastBeforeLoss={lastBeforeLoss} conflictStatus={p.conflict_status} suppressed={Boolean(p.suppressed_at)}/>
    </header>
    {flash.saved==="1" && <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">Prospect saved. No outreach was sent.</p>}
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        {p.architect_status!=="not_started" && <section className="rounded-2xl border border-violet-200 bg-violet-50 p-5 space-y-3"><p className="text-xs font-bold uppercase tracking-wider text-violet-800">Architect · Audit</p><h2 className="text-lg font-bold text-violet-950">{architectStatusNames[p.architect_status]}</h2><p className="text-sm text-violet-900">Checked {p.architect_date}</p><p className="break-words whitespace-pre-wrap text-sm text-violet-950">{p.architect_summary}</p><div className="flex flex-wrap gap-3">{p.architect_result_url&&validPublicUrl(p.architect_result_url)&&<a href={p.architect_result_url} target="_blank" rel="noreferrer" className="rounded-xl bg-violet-800 px-4 py-3 text-sm font-semibold text-white">Open internal audit result ↗</a>}{p.architect_evidence_url&&validPublicUrl(p.architect_evidence_url)&&<a href={p.architect_evidence_url} target="_blank" rel="noreferrer" className="rounded-xl border border-violet-400 px-4 py-3 text-sm font-semibold text-violet-950">Supporting evidence ↗</a>}</div></section>}
        <SalesProspectForm key={p.revision} prospect={p} today={centralDate()}/>
      </div>
      <section className="surface h-fit min-w-0 space-y-4 p-4 sm:p-5">
        <div><h2 className="text-lg font-semibold text-navy-900">Recorded history</h2>
          <p className="text-xs text-muted-foreground">Append-only evidence from actual saves, in Central time.</p></div>
        {history.error || history.count===null ? <p role="alert" className="text-sm text-red-700">History unavailable. Refresh to retry.</p> : <>
          {(history.data??[]).map(h=><details key={h.revision} className="rounded-xl border p-3 text-sm">
            <summary className="cursor-pointer font-medium break-words">#{h.revision} · {h.event_kind==="architect_audit"?"Architect audit · ":h.event_kind==="suppression"?"Suppression · ":""}{h.from_stage && h.from_stage!==h.to_stage?salesStageNames[h.from_stage]+" → ":""}{salesStageNames[h.to_stage]}</summary>
            <p className="mt-1 text-xs text-muted-foreground">{time(h.recorded_at)} · {names.get(h.actor_id)??"Recorded admin"}</p>
            <p className="mt-2 whitespace-pre-wrap break-words">{h.change_note}</p>
            <details className="mt-2"><summary className="cursor-pointer text-xs font-medium text-muted-foreground">Source snapshot</summary>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-2 text-xs">{JSON.stringify(h.snapshot,null,2)}</pre>
            </details>
          </details>)}
          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{history.count} recorded revisions</span>
            <div className="flex gap-3">
              {historyPage>1&&<Link href={`/sales/${id}?hist=${historyPage-1}`} className="underline">Previous</Link>}
              {historyPage*25<history.count&&<Link href={`/sales/${id}?hist=${historyPage+1}`} className="underline">Next</Link>}
            </div>
          </div>
        </>}
      </section>
    </div>
  </div>;
}
