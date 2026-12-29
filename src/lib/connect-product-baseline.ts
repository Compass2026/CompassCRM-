// Versioned product contract. This module is deliberately pure: it never provisions
// a tenant, copies another business, sends a message, or contacts a provider.
export const CONNECT_BASELINE_VERSION = "1.0-draft";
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
