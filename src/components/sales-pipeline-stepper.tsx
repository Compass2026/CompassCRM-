import { salesStageNames, type CompassSalesStage, type ConflictStatus } from "@/lib/compass-sales";
import { salesPipelineProgress, type SalesPipelineStepState } from "@/lib/compass-sales-pipeline";

const stateLabels: Record<SalesPipelineStepState, string> = {
  complete: "Completed", current: "Current stage", upcoming: "Upcoming",
  "last-reached": "Last reached", "not-reached": "Not reached", unverified: "Not verified",
};
const bubbleStyles: Record<SalesPipelineStepState, string> = {
  complete: "border-emerald-600 bg-emerald-600 text-white shadow-sm",
  current: "border-blue-700 bg-blue-700 text-white shadow-md ring-4 ring-blue-100",
  upcoming: "border-slate-300 bg-white text-slate-600",
  "last-reached": "border-orange-600 bg-orange-500 text-navy-900 shadow-sm ring-4 ring-orange-100",
  "not-reached": "border-slate-200 bg-slate-100 text-slate-500",
  unverified: "border-dashed border-slate-400 bg-slate-50 text-slate-600",
};
const labelStyles: Record<SalesPipelineStepState, string> = {
  complete: "text-emerald-800", current: "text-blue-800", upcoming: "text-slate-600",
  "last-reached": "text-orange-800", "not-reached": "text-slate-600", unverified: "text-slate-600",
};

function Checkmark() {
  return <svg aria-hidden="true" className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6"/></svg>;
}

export function SalesPipelineStepper({stage,lastBeforeLoss,conflictStatus,suppressed}:{
  stage:CompassSalesStage;
  lastBeforeLoss:CompassSalesStage|null;
  conflictStatus:ConflictStatus;
  suppressed:boolean;
}) {
  const progress=salesPipelineProgress(stage,lastBeforeLoss);
  const hold=suppressed ? "Do not contact · suppression recorded" : conflictStatus==="blocked" ? (stage==="lost" || stage==="won" ? "Conflict blocked · recorded" : "Conflict blocked · hold for review") : null;
  return <section aria-label="Sales pipeline progress" data-sales-pipeline className="space-y-5 rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h2 className="text-base font-bold text-navy-900 sm:text-lg">Sales pipeline</h2>
        <p className="text-sm text-slate-700">{progress.lost ? "Closed without a win" : stage==="won" ? "Closed won" : "Progress toward winning this prospect"} <span className="text-slate-500">·</span> {progress.lost ? "Alternative outcome" : `Stage ${progress.activeStep} of ${progress.steps.length}`}</p>
      </div>
      {hold && <p role="note" data-sales-pipeline-hold className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-900">{hold}</p>}
    </div>
    <ol aria-label="Ordered sales stages" className="grid grid-cols-2 gap-y-5 sm:grid-cols-4 lg:grid-cols-8">
      {progress.steps.map(({stage:step,state,number},index)=>{
        const next=progress.steps[index+1];
        // Connect only stages on the same responsive row. Completed edges
        // require recorded progress at both ends; future/loss edges stay neutral.
        const connectorVisible=index%2===0?"block":index%4===3?"hidden lg:block":"hidden sm:block";
        const recordedEdge=state==="complete" && next && ["complete","current","last-reached"].includes(next.state);
        const isWon=step==="won" && state==="current";
        const className=isWon?"border-emerald-700 bg-emerald-700 text-white shadow-md ring-4 ring-emerald-200":bubbleStyles[state];
        return <li key={step} data-pipeline-step={step} data-step-state={state}
          aria-current={state==="current"?"step":undefined}
          className="relative flex min-w-0 flex-col items-center px-1 text-center">
          {next && <span aria-hidden="true" className={`pointer-events-none absolute left-1/2 top-6 h-1 w-full -translate-y-1/2 rounded-full ${connectorVisible} ${recordedEdge?"bg-emerald-400":"bg-slate-200"}`}/>}
          <span className={`relative z-10 grid size-12 shrink-0 place-items-center rounded-full border-2 text-base font-bold tabular-nums ${className}`} aria-hidden="true">
            {state==="complete" || isWon ? <Checkmark/> : number}
          </span>
          <span className="mt-2 min-h-10 break-words text-sm font-bold leading-5 text-navy-900">{salesStageNames[step]}</span>
          <span className={`mt-1 text-xs font-semibold leading-4 ${isWon?"text-emerald-800":labelStyles[state]}`}>{stateLabels[state]}</span>
        </li>;
      })}
    </ol>
    {progress.lost && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-300 bg-rose-50 p-3" data-sales-pipeline-outcome="lost" aria-current="step">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-rose-700 text-lg font-bold text-white">×</span>
      <div className="min-w-0">
        <p className="text-sm font-bold text-rose-900">Lost · Current outcome</p>
        <p className="text-xs leading-relaxed text-rose-800">{progress.lastReached ? `Last recorded stage: ${salesStageNames[progress.lastReached]}. Later stages were not reached.` : "Loss is recorded, but the previous stage could not be verified. No earlier progress is assumed."}</p>
      </div>
    </div>}
    <p className="text-xs text-slate-600">Reflects saved prospect progress. Use the existing stage controls below to record a verified update.</p>
  </section>;
}
