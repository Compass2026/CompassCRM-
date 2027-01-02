# BHG automatic customer-care acknowledgment — release candidate (disabled)

This package adds no schedules or settings rows. It is not an authorization to send. Existing manager-only website workflow (all three BHG sites), manual SMS and owner alerts remain separate. The new worker has an independent default-off environment gate and 32+ character secret, server-selected tenant, and tenant-specific default-off SQL configuration. The SQL is a separately reviewed additive candidate, not an automatic migration. Release of the worker and UI while both gates are off does not start any sends.

## Approved draft and initial source scope

Tom's January 1 approval is for the existing verified toll-free registration linkage and this **draft** only, not actual customer sends:

> BHG Safety Partners: Thanks for reaching out! We’ve received your inquiry and our team will follow up with you. Reply HELP for help or STOP to opt out.

Only BHG Safety website forms with exact current `bhg-sms-consent-2026-10-02` opt-in receipt in the consent audit trail can be eligible for the initial activation. The other two BHG websites stay internal-only until their actual opt-in language, privacy/terms and captured receipts are verified. No marketing, cold outreach, replay, vendor, spam, test, linked, already contacted, opted-out, unknown or no-consent lead is eligible. The current customer phone and contact must exactly match, and the existing manager must classify a genuine buyer before any dispatch; automatic acknowledgment does not replace a human response deadline.

## Guard mechanics

- Separate settings explicitly allow a bounded tenant/source scope, exact approved template version/body, activation timestamp and fresh verified sender evidence. No row means off. Eligibility is bounded to 10 per iteration, new receipts after activation and within 60 minutes.
- Service-only RPCs are inaccessible to anon/authenticated roles; private RLS tables are inaccessible even to general service-role table queries. The DB locks the existing BHG staff pilot, shared recipient advisory lock and exact consent row; checks assignment revision, current lead/receipt, real exact consent, account, source and sender. It reserves one canonical pending SMS row under stable receipt request UUID with system provenance, no fictional staff actor.
- After credentials are resolved, a second one-shot transaction fences current consent, STOP/inbound/manual outbound, current sender/registration/route and assignment. An expired, failed or ambiguous fence cannot be retried. Actual Twilio Advanced Opt-Out remains the final external guard if STOP arrives after commit. `From` and `MessagingServiceSid` must both identify the verified sender and approved service; no fallback to another sender or parent key.
- Canonical signed status webhook updates the exact pending message. Never retry ambiguous or failed provider delivery. The manager UI distinguishes pending/submitted/delivered/failed system acknowledgment, keeping the human follow-up target scheduled after a system receipt; human response and suppression still hold it.
- Test-only inquiries cannot be classified as genuine buyers. A future actual provider test must have its own explicitly approved, allowlisted test-only path/recipient and genuine exact form consent; do not falsify a buyer or create a sales assignment to prove customer texting. No real message in these rehearsals.

## QA and release

Synthetic PGlite and mocked provider/worker tests cover default-off, roles, no history, no duplicate attempts, exact sender, missing/wrong consent, current reply/STOP, vendor/test, no cross-tenant access, failure/uncertain/no retry, invalid worker requests and candidate bounds. Native PostgreSQL 17.6 replay of all 176 repository migrations plus production-shaped staff contract exercises real `authenticator` service_role permissions, concurrent reserve and fence, canonical synthetic delivery status, and actual STOP arriving between reservation and dispatch. No live provider calls.

Before release: verify exact base and deployment, app/worker typecheck and CI, current prod schema and canonical function shape, UI regression, independent final review and safe rollback. For disabled release install additive candidate with zero settings rows, deploy new dedicated worker JWT verification on but worker flag absent and no key, no cron, no sender/disclosure/template settings changed. No change to existing Communications edge or manual send. Then separate exact activation approval and controlled sender test. Rollback by disabling dispatch settings and worker gate; preserve history and manual SMS.
