export const BUSINESS_PROFILES = [
  { key: "apple_business_connect", name: "Apple Maps", setup: "https://businessconnect.apple.com/", hosts: ["apple.com"] },
  { key: "bbb", name: "Better Business Bureau", setup: "https://www.bbb.org/get-listed", hosts: ["bbb.org"] },
  { key: "nextdoor", name: "Nextdoor", setup: "https://business.nextdoor.com/en-us/getting-started/business-page", hosts: ["nextdoor.com"] },
  { key: "foursquare", name: "Foursquare", setup: "https://business.foursquare.com/", hosts: ["foursquare.com"] },
  { key: "yellow_pages", name: "Yellow Pages", setup: "https://www.yellowpages.com/", hosts: ["yellowpages.com", "yp.com"] },
  { key: "manta", name: "Manta", setup: "https://www.manta.com/business-listings/listings-faq", hosts: ["manta.com"] },
  { key: "yelp", name: "Yelp", setup: "https://biz.yelp.com/", hosts: ["yelp.com"] },
  { key: "bing_places", name: "Bing Places", setup: "https://www.bingplaces.com/", hosts: ["bingplaces.com", "bing.com"] },
  { key: "chatgpt_business", name: "ChatGPT Business Profile", setup: "https://openai.com/business/businesses-in-chatgpt/", hosts: ["openai.com", "chatgpt.com"] },
] as const;

export const INDUSTRY_PROFILES = [
  { key: "owens_corning", name: "Owens Corning Contractor Directory", setup: "https://www.owenscorning.com/en-us/roofing/contractors/", hosts: ["owenscorning.com"] },
  { key: "houzz", name: "Houzz", setup: "https://www.houzz.com/professionals", hosts: ["houzz.com"] },
  { key: "tesla_installers", name: "Tesla Certified Installer Directory", setup: "https://www.tesla.com/support/energy/how-to-find-certified-installer", hosts: ["tesla.com"] },
  { key: "linkedin_company", name: "LinkedIn Company Page", setup: "https://business.linkedin.com/advertise/linkedin-pages", hosts: ["linkedin.com"] },
] as const;

export const PROFILE_CATALOG = [...BUSINESS_PROFILES, ...INDUSTRY_PROFILES] as const;
export type BusinessProfile = (typeof PROFILE_CATALOG)[number];

// An optional profile belongs in a client's view only after it has been assigned.
export function assignedIndustryProfiles(records: Pick<BusinessProfileAccess, "provider">[]) {
  const assigned = new Set(records.map((record) => record.provider));
  return INDUSTRY_PROFILES.filter((provider) => assigned.has(provider.key));
}
export const PROFILE_ACCESS = {
  unchecked: "Not checked",
  verified: "Access verified",
  pending: "Access requested",
  no_access: "No access",
  not_applicable: "Not applicable",
} as const;
export type ProfileAccess = keyof typeof PROFILE_ACCESS;

export type BusinessProfileAccess = {
  client_id: string;
  provider: BusinessProfile["key"];
  access_status: ProfileAccess;
  profile_url: string | null;
  manage_url: string | null;
  scope_note: string;
  checked_at: string | null;
  updated_at: string;
  checked_by: string | null;
};

export function profileUrl(raw: string, provider: BusinessProfile): string | null {
  if (!raw || raw.length > 2000 || /[\s\\]/.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || u.port ||
      !provider.hosts.some((h) => u.hostname === h || u.hostname.endsWith("." + h))) return null;
    // Reject common credential parameters; ordinary place identifiers may be in the query.
    const sensitive = [...u.searchParams.keys()].some((key) => /token|secret|password|code|session|auth|signature|api.?key/i.test(key));
    if (sensitive || (u.hash && /token|secret|password|code|session|auth|signature|api.?key/i.test(u.hash))) return null;
    return u.href.length <= 2000 ? u.href : null;
  } catch {
    return null;
  }
}

export function accessSummary(records: Pick<BusinessProfileAccess, "provider" | "access_status">[]) {
  const statuses = new Map(records.map((r) => [r.provider, r.access_status]));
  return {
    verified: BUSINESS_PROFILES.filter((p) => statuses.get(p.key) === "verified").length,
    applicable: BUSINESS_PROFILES.filter((p) => statuses.get(p.key) !== "not_applicable").length,
    unchecked: BUSINESS_PROFILES.filter((p) => !statuses.has(p.key) || statuses.get(p.key) === "unchecked").length,
  };
}
