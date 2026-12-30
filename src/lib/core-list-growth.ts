// Pure review-display rule. The database remains authoritative for approval,
// including normalized-term and ownership checks.
export const CORE_LIST_MIN = 50;
export const CORE_LIST_MAX = 100;
export function coreListReviewable(ids: string[], valid: number, prior?: string[]): boolean {
  if (ids.length < CORE_LIST_MIN || ids.length > CORE_LIST_MAX ||
      valid !== ids.length || new Set(ids).size !== ids.length) return false;
  const growth = ids.length > CORE_LIST_MIN || (prior?.length ?? 0) > CORE_LIST_MIN;
  return !growth || (!!prior && prior.length >= CORE_LIST_MIN && prior.length <= ids.length && prior.every((id, i) => ids[i] === id));
}
