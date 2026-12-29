# Compass Connect product baseline (draft, Dec 29 2026)

## Product boundary

One customer-facing product, with a separate web/mobile experience and stable tenant-scoped services integrated with the agency Compass CRM. Reuse the existing BHG Connect implementation and historical client records, preserve the current pilot and its permissions. No new client stores or copied production data. The internal Compass workspace should use the common communication/campaign services linked to the canonical Compass Sales pipeline. A clean sales demo must never read a real client's records, expose their conversation history, or invoke paid providers. The /connect-baseline route is the empty, team-only starter preview (no customer records, no providers). The /connect-demo route is a separate fictional sales workspace, using the same UI and versioned product contract. Both are local-state only, not the live product or an app-store-ready app. Never clone demonstration data into an actual tenant. Trek is a configurable private working name pending name clearance before external branding.

## Seven core areas and benchmark additions

| Area | Baseline |
|---|---|
| Dashboard | Needs attention, missed lead/communication triage, open/won revenue (booked distinct from paid), attributed outcomes |
| Contacts & leads | One customer/contact and opportunity history, qualified lead intake, owner, service, source, scores, tags and custom fields, saved segments, duplicate/repeat-contact review, import/export, embeddable forms, website chat |
| Inbox | Verified website, eligible Google/social, phone, SMS and email channels; lead context, notes/files, voicemail/callback, consent-aware recording and transcripts only where approved |
| Pipeline | Configurable stages, forecast, assignment, next action, simple estimates/quotes and payment-link capability, explicit outcome; no full invoicing/accounting by default |
| Calendar & tasks | Agenda, follow-ups, booking links, reminders and calendar connections |
| Campaigns & automation | Email campaigns, separately permitted marketing SMS, drip templates/trigger, missed call, new lead, estimate, post-job review, reactivation; suppression, consent, reply stop, sequence state, previews and approvals |
| Marketing & growth | Verified posts/articles/website work, ranking and traffic data, channel attribution, paid media when linked, review monitoring/requests (honest feedback; no gating), lead-to-revenue |

Shared settings: organization/user membership and roles, per-client branding/services/locations/timezone, source identity and receiver settings, consent records, cost and approval gates, connected provider modules, audit log/export. Channels disabled until provisioned and end-to-end verified; no metrics labeled zero when missing.

## AI capabilities

- AI Receptionist: optional verified third-party voice/chat provider, receives inbound contact, captures and qualifies, only books against an authorized calendar, escalates to humans, gives appropriate disclosures, no unauthorized promises or access, no autonomous customer calls/SMS. Account-specific knowledge and escalation policies.
- Trek (working name): tenant-scoped assistant embedded in interface, recommends actionable priorities and drafts content, explicitly distinguishes verified receipts from inference, can preview changes, action confirmations for messages or consequential writes, no full database privileges. Surface authorized aggregate recurring client questions and workflow pain points to Compass for Relay/Navigator/Forge/Bridge; no sharing raw call transcripts or private records across clients. Include AI/provider boundaries, consent, human handoff, traceability, opt-out, and security review.
- Demo shows scripted insights and a fictional reception event, not real model calls, AI answers or vendor integration.

## Competitor benchmark

HighLevel official product/pricing (https://www.gohighlevel.com/pricing): CRM/pipeline, unified conversations, email/SMS, workflows, forms/surveys, reputation, payment/invoice, industry templates. HubSpot (https://www.hubspot.com/products): CRM contacts, companies/deals, custom properties and shared inbox, booking, forms, sequences, reporting. Salesforce Sales Cloud (https://www.salesforce.com/sales/cloud/): opportunity/account/contact/activity, flow automation, forecasting, quotes and mobile. Capabilities vary by tier. Do not duplicate enterprise functions unnecessary for Compass clients. Review providers and fees before any additional purchase.

## Phases / acceptance

1. Clean template and separate fictional sales demo: seven areas, real interactive navigation/local draft actions, responsive desktop/mobile, explicit simulation labels, private team-only, no external calls, no live provider or business records. Reset and refresh erase local changes. This is a visual product specification rather than backend feature completion.
2. Standardize existing BHG core behind tenant-scoped APIs. Preserve data/permission grants and validate membership boundaries. Inventory actual functionality vs proposed. Harbor provisioning workflow and disabled defaults for paid/communication features. Agency access separately authorized. Verify real inbound and follow-up receipts, actual source identity, status/next actions, provider failures/cost, first true win and booked/collected differentiation.
3. Compass internal sandbox/dogfood and approved client-specific rollout (Lucas proposed). Campaign delivery and assistant capabilities incremental, tested with authorized controlled data and messages. No broad client release until BHG pilot and owner decision.
4. Web/PWA and native mobile packaging after protected authentication and feature parity; one app distribution, many organizations. Store publication, billing, review/permissions require owner decision.

Out of core unless individually enabled: full quote/proposal/contract system, invoicing/accounting and QuickBooks, dispatch, job/crew management, field assets/photography, payment collection, complex funnel builder and enterprise reporting.

No BHG/agency source or schema changes, provider credentials, database writes, outbound messages, bookings, payment links or real AI calls are included in the demo PR.

## Standard provisioning and release contract (approved Dec 29)

- Brand palette: deep navy #112847, light blue #DCEEFF, rich orange #E65C16, soft orange #FFE7D2. One responsive app, clear large action controls and readable contrast. Trek | Your AI Business Guide (configurable working label).
- The versioned `src/lib/connect-product-baseline.ts` contract starts with no business name, timezone, service or locations; all 15 provider states not connected, outbound, AI actions and billing off. Two isolated preview routes share navigation; only sales route is populated with examples. The preview is not tenant provisioning or persistence.
- Real product build order: (1) extract shared tenant-scoped BHG inquiry, status/follow-up, communications and attribution services, test existing pilot unchanged; (2) persistent onboarding records and secure organization membership, baseline settings, idempotent provisioning with per-account permissions; (3) cross-channel contact identity, calendar, quote and review adapters; (4) consent-gated campaign audience/drafts, scheduler, receipts and suppression; (5) authorized inbound receptionist and Trek read/draft/confirmed-action tooling, minimum scoped aggregate feedback; (6) staged verified internal Compass dogfood and Lucas pilot before store release. Each stage has tests using isolated fixtures and no real data copied from BHG.
- No secrets needed for drafting/isolated QA. Before pilot activation: owner-approved business identity and roles, exact provider account/number/email domain, verified consent and opt-out records, channel handoffs and approved budget. Voice/chat vendor selection, AI costs/permissions and Apple/Google developer enrollment are separate decisions only when relevant. No provider/account purchase or live client enrollment now.
- Acceptance: zero cross-tenant reads or mutations, one reproducible clean provision and duplicate-safe repeat, no real outbound by default, correct provider receipts and errors, authorized booking (unassigned when no staff/calendar), explicit unknown metrics, time-zone-aware follow-ups, independent Sentinel QA and mobile browser checks. Existing BHG pilot remains live and unchanged.

## Unified flagship — user directive Dec 29, 1:41 CT

A single main template combines BHG's proved workflow and the seven-area interface, not separate CRMs. Product keeps Needs Attention, reason/next step, real lead timeline, pipeline confirmations, repeat contact review, booked revenue versus collected cash, verified work links, business-number callback. Optional training/safety workflows stay configured for BHG only.

January BHG sales team: owner, sales manager, representative (assigned leads/My queue), optional explicitly scoped reader. Distinct identities, no shared logins. Unassigned queue, deliberate assignment/reassignment with audit and compare-and-save revision, manager roll-up, reminders and response/outcome metrics. Do not extend the existing account-wide pilot grant to sales reps; every projection, command, stored history, send, call and Trek action needs approved role scope including revocation and cross-client checks. Invitations remain off. Fictional UX displays team queues, owner filters and proposed role descriptions; it is not a role security claim.

BHG upgrade in place, after private unified template and real authentication/roles reviewed. Maintain existing BHG login, canonical records, 33 unclassified legacy closes (never convert to wins), lead source IDs/contact histories, channel permissions and consent; maintain internal-only raw rank visibility. Check simultaneously changing BHG work before integrating; no production change in this draft. Clean-template Lucas remains separate pilot. First verify real DB/browser persistence, per-tenant local time (Pacific/Central month boundary), roles and assigned-only read/write; then select modules and upgrade release scope with Tom. Staff roster and exact permissions/control policy must be verified before invitations.
