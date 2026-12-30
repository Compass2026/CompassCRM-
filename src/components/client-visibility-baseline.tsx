import {auditChecks,statusNames,visibilityNames,type AuditFinding} from "@/lib/architect-deep-audit";
import {comparableFinding,type ClientAuditRevision} from "@/lib/client-visibility-audit";
import {websiteGrade} from "@/lib/architect-scorecard";
function result(f:AuditFinding|undefined){
 if(!f)return "Not checked";
 if(f.visibility)return f.visibility.kind==="ranked"?"Observed #"+f.visibility.rank:visibilityNames[f.visibility.kind];
 return statusNames[f.status];
}
const date=(stamp:string)=>new Date(stamp).toLocaleDateString("en-US",{timeZone:"America/Chicago",year:"numeric",month:"short",day:"numeric"});
export function ClientVisibilityBaseline({baseline,current,today}:{baseline:ClientAuditRevision|null;current:ClientAuditRevision|null;today:string}){
 if(!baseline)return <section className="surface border-2 border-slate-300 p-4 sm:p-6"><h2 className="text-xl font-extrabold">Day Zero baseline</h2><p className="mt-2 text-sm text-muted-foreground">No frozen baseline exists. Record actual evidence, then freeze the first observed snapshot. Existing clients cannot be assigned an invented pre-engagement baseline.</p></section>;
 const bGrade=websiteGrade(baseline.website_review,today),cGrade=websiteGrade(current?.website_review,today);
 const changes=auditChecks.filter(c=>JSON.stringify(baseline.evidence[c.id]??null)!==JSON.stringify(current?.evidence[c.id]??null));
 return <section className="surface space-y-4 p-4 sm:p-6" data-baseline-comparison>
 <div><h2 className="text-xl font-extrabold text-navy-900">Frozen baseline vs. latest observations</h2><p className="text-sm text-muted-foreground">Frozen {date(baseline.recorded_at)} · revision {baseline.revision} · Latest {current?date(current.recorded_at):"—"} · revision {current?.revision??"—"}. This is an actual first observed snapshot, not reconstructed history. Different sample scope is not comparable rank progress.</p></div>
 <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border-2 border-slate-400 bg-slate-100 p-4"><p className="text-sm font-bold">Baseline website</p><p data-baseline-grade className="text-2xl font-extrabold">{bGrade?bGrade.score+"/100 · "+bGrade.grade:"Not graded"}</p></div><div className="rounded-xl border-2 border-sky-400 bg-sky-50 p-4"><p className="text-sm font-bold">Latest website</p><p data-current-grade className="text-2xl font-extrabold">{cGrade?cGrade.score+"/100 · "+cGrade.grade:"Not graded"}</p></div></div>
 <details className="rounded-xl border p-3"><summary className="cursor-pointer font-bold">{changes.length} check(s) have changed recorded evidence · compare dated observations</summary>
 <div className="mt-3 space-y-2">{changes.length?changes.map(check=>{
  const a=baseline.evidence[check.id],b=current?.evidence[check.id],delta=comparableFinding(a,b);
  return <article className="rounded-xl border p-3" data-baseline-check={check.id} key={check.id}><h3 className="font-bold">{check.label}</h3><div className="mt-2 grid gap-2 sm:grid-cols-2">
  <div className="rounded-lg border-2 border-slate-300 bg-slate-50 p-2"><p className="text-xs font-bold">Baseline</p><p className="font-semibold">{result(a)}</p>{a&&<p className="text-sm break-words">{a.observed_on} · {a.observation} · Scope: {a.scope}</p>}</div>
  <div className="rounded-lg border-2 border-sky-300 bg-sky-50 p-2"><p className="text-xs font-bold">Latest</p><p className="font-semibold">{result(b)}</p>{b&&<p className="text-sm break-words">{b.observed_on} · {b.observation} · Scope: {b.scope}</p>}</div>
  </div>{delta!==null?<p className="mt-2 text-sm font-bold">Same-query observed rank change: {delta>0?"up "+delta:delta<0?"down "+Math.abs(delta):"unchanged"} · exact market/device/scope match.</p>:<p className="mt-2 text-xs text-muted-foreground">Recorded evidence differs; no normalized rank change inferred.</p>}</article>;
 }):<p className="text-sm text-muted-foreground">No later check observation recorded yet.</p>}</div>
 </details></section>;
}
