import Link from "next/link";
import {notFound} from "next/navigation";
import {salesAdminClient} from "@/lib/compass-sales-server";
import {centralDate} from "@/lib/compass-sales";
import {isUuid} from "@/lib/tasks";
import {normalizedEvidence,auditChecks} from "@/lib/architect-deep-audit";
import {loadClientVisibilityDelivery} from "@/lib/client-visibility-delivery";
import {snapshotFields} from "@/lib/client-visibility-audit";
import {ArchitectScorecard} from "@/components/architect-scorecard";
import {ArchitectDeepAudit,ArchitectSearchVisibility} from "@/components/architect-deep-audit";
import {ArchitectDeepAuditEditor} from "@/components/architect-deep-audit-editor";
import {ClientVisibilityAuditEditor} from "@/components/client-visibility-audit-editor";
import {ClientVisibilityBaseline} from "@/components/client-visibility-baseline";
export const dynamic="force-dynamic";
export default async function ClientVisibilityAuditPage({params,searchParams}:{params:Promise<{clientId:string}>;searchParams:Promise<{saved?:string;details?:string}>}){
 const db=await salesAdminClient(),{clientId:id}=await params;
 if(!isUuid(id))notFound();
 const flash=await searchParams,today=centralDate();
 const [client,current,baseline,history,delivery]=await Promise.all([
  db.from("clients").select("id,name,service_scope").eq("id",id).maybeSingle(),
  db.from("client_visibility_audit_revisions").select("*").eq("client_id",id).order("revision",{ascending:false}).limit(1).maybeSingle(),
  db.from("client_visibility_audit_revisions").select("*").eq("client_id",id).eq("kind","baseline").maybeSingle(),
  db.from("client_visibility_audit_revisions").select("revision,kind,recorded_at,change_note").eq("client_id",id).order("revision",{ascending:false}).limit(25),
  loadClientVisibilityDelivery(db,id,today)
 ]);
 if(!client.data||!["full","map_tracking"].includes(client.data.service_scope))notFound();
 if(client.error||current.error||baseline.error||history.error)return <p role="alert" className="surface p-4">Compass Zero Day Audit records unavailable. Refresh after checking deployment; no counts inferred.</p>;
 const snapshot=snapshotFields(current.data);
 const evidence=normalizedEvidence(snapshot.evidence,today,id);
 const invalid=Object.keys(snapshot.evidence).length!==Object.keys(evidence).length;
 const plan=snapshot.plan_30||snapshot.plan_60||snapshot.plan_90?[snapshot.plan_30?"30d "+snapshot.plan_30:null,snapshot.plan_60?"60d "+snapshot.plan_60:null,snapshot.plan_90?"90d "+snapshot.plan_90:null].filter(Boolean).join(" "):null;
 const audit={architect_status:current.data?"draft" as const:"not_started" as const,architect_date:current.data?centralDate(new Date(current.data.recorded_at)):null,architect_summary:plan,architect_result_url:null,architect_evidence_url:null,architect_website_review:snapshot.website_review};
 const detailUrl="/clients/"+id+"/visibility-audit?details=1";
 return <div className="min-w-0 space-y-5" data-client-zero-day-audit>
 <header className="surface space-y-2 p-4 sm:p-6"><p className="text-sm font-bold uppercase text-sky-800">Compass Zero Day Audit · Architect · private client workspace</p><h2 className="text-2xl font-extrabold">Is your business pointing in the right direction?</h2><p className="text-sm text-muted-foreground">One canonical client, separate from the prospect register. Standard targets are comparisons, not a service agreement. Existing marketing, ranking and CRM records are read-only here.</p>{client.data.service_scope==="map_tracking"&&<p className="rounded-lg border border-sky-400 bg-sky-50 p-3 text-sm">Map-tracking-only account. The full Compass standard is a comparison, not a promise of additional services.</p>}</header>
 {flash.saved==="1"&&<p role="status" className="rounded-xl border-2 border-emerald-500 bg-emerald-50 p-3 font-semibold">Private audit revision recorded. Nothing published or sent.</p>}
 {invalid&&<p role="alert" className="rounded-xl border-2 border-orange-500 bg-orange-50 p-3">Stored evidence needs review; editing withheld to protect prior records.</p>}
 <ArchitectScorecard prospect={audit} asOf={today} clientDelivery={delivery}/>
 <ClientVisibilityBaseline baseline={baseline.data} current={current.data} today={today}/>
 <Link href={flash.details==="1"?"/clients/"+id+"/visibility-audit":detailUrl} className="inline-flex rounded-xl border-2 border-sky-400 bg-sky-50 px-5 py-3 font-bold text-navy-900">{flash.details==="1"?"Back to Compass Zero Day Audit summary":"Open Compass Zero Day Audit deep review · "+auditChecks.length+" checks →"}</Link>
 {flash.details==="1"&&<><ArchitectSearchVisibility evidence={evidence}/><section className="surface space-y-3 p-4 sm:p-6"><h2 className="text-xl font-bold">30 / 60 / 90-day roadmap</h2><div className="grid gap-3 md:grid-cols-3">{([30,60,90] as const).map(day=><article key={day} className="rounded-xl border-2 border-sky-300 bg-sky-50 p-4"><h3 className="font-bold">Day {day}</h3><p className="mt-2 break-words text-sm">{snapshot["plan_"+day as "plan_30"|"plan_60"|"plan_90"]??"No recorded roadmap step yet."}</p></article>)}</div></section><ArchitectDeepAudit evidence={evidence}/></>}
 {!invalid&&<><ArchitectDeepAuditEditor key={current.data?.revision??0} id={id} revision={current.data?.revision??0} today={today} evidence={evidence} client/><ClientVisibilityAuditEditor key={"client-"+(current.data?.revision??0)} id={id} current={current.data} today={today} baseline={!!baseline.data}/></>}
 <details className="surface p-4"><summary className="cursor-pointer font-bold">Recent immutable audit revisions</summary><div className="mt-3 space-y-2">{history.data?.length?history.data.map(h=><article className="rounded-xl border p-3" key={h.revision}><p className="font-bold">Revision {h.revision} · {h.kind} · {new Date(h.recorded_at).toLocaleString("en-US",{timeZone:"America/Chicago"})}</p><p className="text-sm break-words">{h.change_note}</p></article>):<p className="text-sm text-muted-foreground">No audit revisions recorded.</p>}</div></details>
 </div>;
}
