import { auditGroups,auditCoverage,statusNames,visibilityPlatforms,visibilityNames,type DeepAuditEvidence,type AuditFindingStatus,type AuditFinding } from "@/lib/architect-deep-audit";
const tones:Record<AuditFindingStatus|"not_checked",string>={strong:"border-emerald-500 bg-emerald-50 text-emerald-950",gap:"border-orange-500 bg-orange-50 text-orange-950",mixed:"border-amber-400 bg-amber-50 text-amber-950",unavailable:"border-slate-400 bg-slate-100 text-slate-700",not_applicable:"border-slate-400 bg-slate-100 text-slate-700",not_checked:"border-slate-300 bg-slate-50 text-slate-600"};
function EvidenceLink({finding}:{finding:AuditFinding}){
 return <a className="underline break-all" href={finding.source} target="_blank" rel="noreferrer noopener">{finding.source_kind==="client_record"?"Open authorized client record":"Open public evidence"}</a>;
}
export function ArchitectSearchVisibility({evidence}:{evidence:DeepAuditEvidence}){
 return <section aria-label="Search Visibility overview" className="surface min-w-0 space-y-4 p-4 sm:p-6">
 <div><p className="text-sm font-bold uppercase tracking-wider text-sky-800">Where they show up</p><h2 className="text-2xl font-extrabold text-navy-900">Search Visibility</h2><p className="mt-1 text-sm text-muted-foreground">Separate actual organic ranks, map listing presence, and AI mentions. Every result is tied to its recorded query, market, environment, date and authorized evidence. Not checked is not absent.</p></div>
 <div className="grid gap-3 md:grid-cols-2">{visibilityPlatforms.map(([id,label])=>{
 const f=evidence[id],v=f?.visibility;
 return <article key={id} data-visibility-platform className={"rounded-xl border-2 p-4 min-w-0 "+tones[f?.status??"not_checked"]}>
 <p className="text-sm font-bold">{label}</p><p className="mt-1 text-xl font-extrabold break-words">{v?v.kind==="ranked"?"Observed #"+v.rank:visibilityNames[v.kind]:"Not checked"}</p>
 {f&&v?<div className="mt-3 space-y-1 text-sm break-words"><p><strong>Query / prompt:</strong> {v.query}</p><p><strong>Market:</strong> {v.market} · <strong>Environment:</strong> {v.environment}</p><p><strong>Scope:</strong> {f.scope}</p><p>{f.observed_on} · <EvidenceLink finding={f}/>{v.citation_url&&<> · <a className="underline break-all" href={v.citation_url} target="_blank" rel="noreferrer noopener">Cited URL</a></>}</p></div>:<p className="mt-2 text-sm">No recorded result or source.</p>}
 </article>;})}</div>
 </section>;
}
export function ArchitectDeepAudit({evidence}:{evidence:DeepAuditEvidence}){
 const coverage=auditCoverage(evidence);
 return <section aria-label="Deep audit evidence" className="space-y-4 min-w-0" data-deep-audit>
  <div className="surface space-y-4 p-4 sm:p-6">
   <div><h2 className="text-xl font-bold text-navy-900">Evidence coverage · {coverage.recorded} of {coverage.total} recorded</h2>
    <p className="mt-1 text-sm text-muted-foreground">{coverage.assessed} checks have an observed assessment. Unavailable, not applicable and not checked are not gains or losses. No combined grade is inferred.</p></div>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
    {Object.entries(coverage.counts).map(([status,count])=><div key={status} className={"rounded-xl border-2 p-3 "+tones[status as AuditFindingStatus|"not_checked"]}><p className="text-2xl font-extrabold">{count}</p><p className="text-xs font-bold">{statusNames[status as AuditFindingStatus|"not_checked"]}</p></div>)}
   </div>
  </div>
  {auditGroups.map((group,index)=><details key={group.name} className="surface min-w-0 p-4 sm:p-5" data-audit-group>
   <summary className="cursor-pointer text-lg font-bold text-navy-900">{index+1}. {group.name} <span className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-600">{group.checks.filter(([id])=>evidence[id]).length}/{group.checks.length} recorded</span></summary>
   <div className="mt-4 grid gap-3">
    {group.checks.map(([id,label,method])=>{const finding=evidence[id];const status=finding?.status??"not_checked";return <article key={id} id={id} data-deep-check className={"min-w-0 rounded-xl border-2 p-4 "+tones[status]}>
      <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="text-base font-extrabold">{label}</h3><span className="rounded-full border border-current px-3 py-1 text-xs font-bold">{statusNames[status]}</span></div>
      <p className="mt-2 break-words text-sm">{method}</p>
      {finding?<div className="mt-3 space-y-2 border-t border-current/20 pt-3 text-sm"><p className="whitespace-pre-wrap break-words"><strong>Observed:</strong> {finding.observation}</p><p className="whitespace-pre-wrap break-words"><strong>Scope / limitation:</strong> {finding.scope}</p><p className="whitespace-pre-wrap break-words"><strong>Corrective action / next step:</strong> {finding.corrective_action}</p><p className="font-medium">{finding.observed_on} · <EvidenceLink finding={finding}/></p></div>:<p className="mt-2 text-sm font-medium">No recorded evidence. Do not infer absence or zero.</p>}
     </article>;})}
   </div>
  </details>)}
 </section>;
}
