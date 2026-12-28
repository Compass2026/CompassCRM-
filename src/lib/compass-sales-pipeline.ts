import { salesStages, type CompassSalesStage } from "./compass-sales.ts";

// Lost is an alternative closing outcome, never a step after Won.
export const salesPipelineStages = salesStages.filter(
  (stage): stage is Exclude<CompassSalesStage, "lost"> => stage !== "lost",
);
export type SalesPipelineStepState = "complete" | "current" | "upcoming" | "last-reached" | "not-reached" | "unverified";

export function salesPipelineProgress(stage: CompassSalesStage, lastBeforeLoss: CompassSalesStage | null = null) {
  const lost = stage === "lost";
  const activeIndex = lost ? -1 : salesPipelineStages.indexOf(stage);
  // A validated loss may come from any OPEN stage. Won and Lost are both
  // terminal, so a contradictory transition cannot prove earlier progress.
  const lastIndex = lastBeforeLoss && lastBeforeLoss !== "lost" && lastBeforeLoss !== "won"
    ? salesPipelineStages.indexOf(lastBeforeLoss) : -1;
  const verifiedLoss = lost && lastIndex >= 0;
  const steps = salesPipelineStages.map((step, index) => {
    const state: SalesPipelineStepState = lost
      ? !verifiedLoss ? "unverified" : index < lastIndex ? "complete" : index === lastIndex ? "last-reached" : "not-reached"
      : index < activeIndex ? "complete" : index === activeIndex ? "current" : "upcoming";
    return { stage: step, state, number: index + 1 };
  });
  return {
    steps, lost,
    activeStep: activeIndex < 0 ? null : activeIndex + 1,
    lastReached: verifiedLoss ? salesPipelineStages[lastIndex]! : null,
  };
}
