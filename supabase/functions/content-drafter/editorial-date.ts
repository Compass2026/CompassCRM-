/** A reviewed display date, separate from the publisher's scheduling/audit times. */
export function editorialDate(value: unknown, fallback: string): string {
  if (value == null || value === "") return fallback;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || !Number.isFinite(Date.parse(value + "T12:00:00Z"))
      || new Date(value + "T12:00:00Z").toISOString().slice(0, 10) !== value
      || value > fallback) throw new Error("Choose a valid article display date no later than publication.");
  return value;
}
