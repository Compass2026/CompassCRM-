// Versioned product contract. This module is deliberately pure: it never provisions
// a tenant, copies another business, sends a message, or contacts a provider.
export const CONNECT_BASELINE_VERSION = "1.0-draft";
export const CONNECT_TEMPLATE_REVISION = "unified-bhg-02";
export const CONNECT_BRAND = { navy: "#112847", lightBlue: "#DCEEFF", orange: "#E65C16", softOrange: "#FFE7D2" } as const;
export const CONNECT_ASSISTANT = { name: "Trek", title: "Your AI Business Guide" } as const;
export const CONNECT_AREAS = [
  ["Dashboard", "Needs attention, follow-ups, revenue, attribution"],
  ["Contacts", "Contact and lead history, ownership, source, segmentation"],
  ["Inbox", "Unified conversations, callback and response tracking"],
  ["Pipeline", "Opportunities, estimates, forecast and outcomes"],
  ["Calendar", "Appointments, tasks, reminders and booking"],
  ["Campaigns", "Email, opted-in SMS, drip sequences and templates"],
  ["Marketing", "Verified marketing work, search and lead outcomes"],
] as const;
export const CONNECT_ADDITIONS = [
  "Forms, booking and website chat/routing",
  "Reputation and honest review requests",
  "Simple quotes, payment links and forecasts",
  "Custom fields, companies, scoring and saved segments",
  "Reusable workflow templates with suppression and stop rules",
  "AI receptionist",
  "Trek — AI Business Guide",
] as const;
export const CONNECT_PROVIDER_KEYS = [
  "phone", "serviceSms", "marketingSms", "email", "marketingEmail", "social",
  "googleAds", "localServicesAds", "googleBusiness", "calendar", "websiteChat",
  "reviews", "payments", "aiReceptionist", "trek",
] as const;
export type ConnectProvider = typeof CONNECT_PROVIDER_KEYS[number];
export type ConnectProvisioningDraft = {
  version: string;
  businessName: string;
  timeZone: string | null;
  services: string[];
  locations: string[];
  stages: string[];
  providers: Record<ConnectProvider, "not_connected">;
  outboundEnabled: false;
  aiActionsEnabled: false;
  billingEnabled: false;
};
export function newConnectProvisioningDraft(): ConnectProvisioningDraft {
  const providers = Object.fromEntries(CONNECT_PROVIDER_KEYS.map(key => [key, "not_connected"])) as ConnectProvisioningDraft["providers"];
  return { version: CONNECT_BASELINE_VERSION, businessName: "", timeZone: null,
    services: [], locations: [], stages: ["New", "Contacted", "Estimate", "Won", "Lost"],
    providers, outboundEnabled: false, aiActionsEnabled: false, billingEnabled: false };
}

/** Unified display/provisioning specification; never an authorization grant. */
export const CONNECT_TEAM_ROLES = [
  {key:"owner",label:"Owner",scope:"Approved whole business; roles, routing, settings and oversight"},
  {key:"manager",label:"Sales manager",scope:"Team queue, assignment/reassignment and performance; no provider billing"},
  {key:"rep",label:"Sales representative",scope:"Assigned records and own tasks; handoff/claim only by approved policy"},
  {key:"viewer",label:"Read-only",scope:"Explicitly scoped read access; no changes or communications"},
] as const;
export const CONNECT_BHG_PARITY = [
  "Prioritized Needs Attention with reason and next step",
  "One lead record, verified call/text/email history and notes",
  "Repeat-contact review without automatic merges",
  "Dated follow-ups, estimates, won/lost and unclassified legacy closes",
  "Business-number cellular callbacks and consent-aware communication",
  "Verified published work, live links and website outcomes",
  "Booked revenue by acquisition source, unknown data clearly distinguished",
] as const;
export const CONNECT_TEAM_DEFAULTS = { enabled:false, assignmentMode:"manual", newLeadOwner:null, invitationsEnabled:false } as const;
// A fresh template has no actual employee roster, grant, API connection or
// BHG data. Role activation is a separate controlled migration/authorization.

export const CONNECT_OPERATING_CAPABILITIES = [
  "Lead ownership, response deadlines and internal escalation preview",
  "Manager scorecard with receipt-backed event attribution",
  "Role-scoped daily Trek briefing",
  "Guided onboarding, contact import preview and routing setup",
] as const;
export const CONNECT_OPERATING_DEFAULTS = {
  responseDeadlineMinutes: null, internalEscalationEnabled: false,
  importEnabled: false, dailyBriefingDeliveryEnabled: false,
} as const;
