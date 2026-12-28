
# Compass Sales — first working slice

Agency-owned prospecting at `/sales`, in the existing Compass client platform's authenticated admin shell. This is **not** a client inquiry, a new client, a sales automation service, or a new outreach permission. The old service delivery pipelines, Compass Connect client permissions and all publishing schedules remain unchanged.

## Scout and next-owner workflow

- Scout researches 10–20 independent businesses per weekday using public, source-backed business information. Add one record at `/sales/new` or paste up to 20 at `/sales/import`. The batch is all-or-nothing. Both begin in Discovered.
- Record source URLs, checked date and what was actually observed. Unknown scores, decision makers, public business contacts, capacity and deal value stay unknown. Do not put private Found It information, credentials or personal/home contact details into a prospect.
- Before Qualifying, score fit (40), opportunity (30), maturity/capacity (20), reachability (10). Record the evidence and an explicit conflict-screening basis; score must be at least 80. Do not imply cross-company access or conflict clearance.
- Architect prepares detailed footprint direction and subsequent brand onboarding in the existing business process; save the prospect's audit status, check date, short findings/direction, internal result and supporting link on that individual record. Ready for sales requires the actual result link. A labeled immutable audit history event captures revisions; link the existing Executive OS task or approved internal memo rather than duplicate it. Update next owner/action with the agreed handoff. Outreach approval requires the sourced business contact channel and a truthful dated change note. The CRM records approval and subsequent actual contact events; it does not send anything or automatically infer reply/meeting/proposal results.
- Stage is sequential: Discovered → Qualified → Outreach approved → Contacted → Responded → Meeting booked → Proposal → Won; Lost can be recorded from any open stage. A verified suppression/opt-out is irreversible in this first slice and closes an open record. There is no automatic reopening, cold text, calling, email, provider spend, or integration.
- Search business, website, industry or market from the Sales list; stage filters use actual database counts. Every save appends a revision snapshot and authenticated actor. Record a fresh change note. The UI rejects stale revisions; unauthorized direct reads/writes are denied by RLS; history cannot be forged by a direct insert. No synthetic leads are seeded. Website and normalized business+market uniqueness and a conservative existing-client guard help prevent duplicate entries, not a substitute for manual conflict review or name/alias reconciliation.

## Verification and release order

- Run the unit and isolated PGlite migration tests via `npm test`, complete lint/type/build, and replay the entire schema in the existing database sandbox.
- Dedicated `compass-sales-ui` job runs `UI_SPEC=tests/compass-sales-ui.mjs scripts/test-tasks-ui.sh`: a real local replay + PostgREST + fictional auth + Chrome. Covers Admin route and persistence, source/status gate, duplicate, suppression/history, batch rollback, client/member isolation and mobile.
- Production release requires the ordinary approved migration workflow before activating the UI code; do not apply schema or land code before the branch has been independently reviewed against current main. No production test records. After deployment verify signed-in actual Sales URL and admin-only nav, and import only actual authorized, reviewed prospects through the UI. The page displays unavailable instead of assuming zero when reads fail.

Data remains in Compass CRM as system of record; Executive OS stays the coordination surface for the existing Scout task and decision requests, without duplicating prospect rows. A later scoped intake connector or outbound system needs separate authorization and review.
