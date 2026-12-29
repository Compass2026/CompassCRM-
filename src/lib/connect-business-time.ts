// Each provisioned business selects an IANA timezone. Preserve the BHG
// pilot's Central default until its explicit configuration is available.
export const CONNECT_LEGACY_TIMEZONE = "America/Chicago";
export function connectTimeZone(input: unknown): string | null {
  if (typeof input !== "string" || !input.trim() || input.length > 100) return null;
  // Support canonical IANA names, not arbitrary UTC offsets or local abbreviations.
  if (input !== "UTC" && !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+$/.test(input)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: input }).resolvedOptions().timeZone;
  } catch { return null; }
}
export function businessDay(now: number, timeZone = CONNECT_LEGACY_TIMEZONE) {
  const valid = connectTimeZone(timeZone);
  if (!valid) throw new RangeError("Invalid business timezone");
  if (!Number.isFinite(now)) throw new RangeError("Invalid timestamp");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: valid, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  return ["year","month","day"].map(k => parts.find(p => p.type === k)?.value).join("-");
}

export function businessZoneLabel(timeZone=CONNECT_LEGACY_TIMEZONE) {
  return ({"America/Chicago":"Central","America/Los_Angeles":"Pacific","America/New_York":"Eastern","America/Denver":"Mountain","UTC":"UTC"} as Record<string,string>)[timeZone]??timeZone;
}
export function formatConnectWhen(value:string|null|undefined,timeZone=CONNECT_LEGACY_TIMEZONE){
  if(!value)return "—";
  return new Date(value).toLocaleString("en-US",{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZone});
}
