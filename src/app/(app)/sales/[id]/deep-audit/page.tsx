import Link from "next/link";
import {notFound} from "next/navigation";
import {salesAdminClient} from "@/lib/compass-sales-server";
import {isUuid} from "@/lib/tasks";
import {centralDate} from "@/lib/compass-sales";
import {auditPresentation} from "@/lib/architect-scorecard";
import {auditChecks,normalizedEvidence} from "@/lib/architect-deep-audit";
import {ArchitectDeepAudit,ArchitectSearchVisibility} from "@/components/architect-deep-audit";
import {ArchitectDeepAuditEditor} from "@/components/architect-deep-audit-editor";
export const dynamic="force-dynamic";
export default async function DeepAuditPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{saved?:string}>}){
 const db=await salesAdminClient(),{id}=await params;
 if(!isUuid(id))notFound();
 const {data:p,error}=await db.from("compass_sales_prospects").select("id,name,industry,city,state,revision,architect_status,architect_summary,architect_deep_audit").eq("id",id).maybeSingle();
 if(error)return <div className="surface space-y-3 p-5"><Link className="underline" href={"/sales/"+id}>← Prospect scorecard</Link><p role="alert">Deep audit data unavailable. Refresh after checking the deployment.</p></div>;
 if(!p)notFound();
 const flash=await searchParams;
 const roadmap=auditPresentation(p.architect_summary).roadmap;
 const evidence=normalizedEvidence(p.architect_deep_audit,centralDate());
 const evidenceInvalid=Object.keys(evidence).length!==Object.keys(p.architect_deep_audit??{}).length;
 return <div className="space-y-5 min-w-0" data-wide-page>
  <Link href={"/sales/"+id} className="text-sm font-bold text-navy-900 underline">← Back to prospect scorecard</Link>
  <header className="game-hero game-prospect-hero space-y-2">
   <p className="text-xs font-bold uppercase tracking-wider text-sky-800">Compass Zero Day Audit · Architect · private evidence ledger</p>
   <h1 className="break-words">{p.name} · Compass Zero Day Audit</h1><p className="text-base font-bold">Is your business pointing in the right direction?</p>
   <p className="break-words text-sm text-muted-foreground">{p.industry} · {p.city}, {p.state} · Revision {p.revision}</p>
   <p className="text-sm">{auditChecks.length} checks across 10 categories. Separate dated evidence, not an inferred score or proof of private account access. No automatic outreach.</p>
  </header>
  {flash.saved==="1"&&<p role="status" className="rounded-xl border-2 border-emerald-500 bg-emerald-50 p-3 font-bold text-emerald-950">Evidence saved. No outreach was sent.</p>}
  {evidenceInvalid&&<p role="alert" className="rounded-xl border-2 border-orange-500 bg-orange-50 p-3">Some stored evidence cannot be interpreted. Do not infer a result; review the stored record before editing.</p>}
  <ArchitectSearchVisibility evidence={evidence}/>
  <section className="surface space-y-3 p-4 sm:p-6"><h2 className="text-xl font-extrabold text-navy-900">30 / 60 / 90-day roadmap</h2><p className="text-sm text-muted-foreground">The existing Architect audit plan, not duplicate tasks. Corrective actions are recorded with individual findings below.</p><div className="grid gap-3 md:grid-cols-3">{["30","60","90"].map(day=><article key={day} className="rounded-xl border-2 border-sky-300 bg-sky-50 p-4"><h3 className="text-lg font-bold text-navy-900">Day {day}</h3><p className="mt-2 text-sm break-words">{roadmap.find(item=>item.day===day)?.text??"No recorded roadmap step yet."}</p></article>)}</div></section>
  <ArchitectDeepAudit evidence={evidence}/>
  {!evidenceInvalid&&p.architect_status!=="not_started"?<ArchitectDeepAuditEditor key={p.revision} id={id} revision={p.revision} today={centralDate()} evidence={evidence}/>:<p className="surface p-4 text-sm">Begin an Architect draft in the prospect record before recording individual checks.</p>}
 </div>;
}
