# Meta lead intake boundary rehearsal (not deployed)

This draft is an offline prototype only. It does not include an Edge Function
entrypoint, live data store, migration, secret, webhook registration or user
interface. The current source constraint supports website and phone only;
the existing inquiry RPC also queues alerts and clamps old timestamps.
Do not route a Meta form into that RPC masquerading as website intake.

Pilot: use one *existing* verified Page/account and form, with client-specific
administrator approval, no new ads or form. Use Zernio API v2, scope its
webhook to the exact connected account/profile, subscribe only to
lead.received, validate Standard Webhooks signature against raw bytes,
deduplicate delivery ID and stable leadgen ID within approved source, and
project to canonical client inquiry once. Maintain immutable provenance
and actual provider submission time; no SMS or marketing consent inferred.
Read-only historical reconciliation via GET /v2/leads, with overlapping
windows and pagination, explicitly report recovery gaps, unknown statuses,
archived forms, and any field mappings requiring review.

The Store contract deliberately requires an atomic verified commit; the
test store is fictional, in-memory and not suitable for deployment.
Implement the narrowly scoped private receipt registry and approved source
binding linked to the canonical inquiry (not a parallel CRM), default off;
enforce exact tenant and source foreign keys, transactional locking,
idempotency/no changed replay, no new portal/account permissions and no
alerts. Add a distinct source type only after checking every source
constraint, existing report and RLS behavior. For historic data preserve
source time and distinguish raw submissions from qualified sales leads,
spam, tests and hiring. Keep arbitrary form responses and truncated/
unmapped payloads out of logs; use an authorized, monitored reconciliation
path for rejected/parked deliveries. If a field mapping is required,
review only the specific form configuration, not unrelated contact data.

Required before release: real isolated PostgreSQL durable receipt/duplicate
test; source and client closed-gate tests; explicit cross-tenant read/write
checks including legacy portal, real historical polling cursor tests,
signature/retry counters, private retention and deletion handling,
independent review and tested exact current-main merge. Then separately
approved exact production binding, secret provision and controlled test
receipt; no business messaging, ads, spend, or access enlargement.

Provider docs:
- https://docs.zernio.com/platforms/meta-ads/lead-forms
- https://docs.zernio.com/webhooks/ads/lead-received
- https://docs.zernio.com/webhooks

## Atomic receipt rehearsal (second draft stage)

A deferred SQL candidate and service-only RPC adapter now project one
approved form into the existing inquiries/events tables, with a private
identity/receipt registry. The narrow initial pilot requires CRM Lite enabled
and client portal off; it does not enable either setting. It records only
minimum contact details, historical source time and validated attribution;
the inquiry is unqualified and no contact is auto-created or merged.
No notification, consent or provider write occurs.

PGlite verifies the candidate against a minimal synthetic schema contract,
not the full existing migration set or hosted roles. The draft has no
deployable endpoint, no active migration or real binding. Remaining release
gates: full migration replay including actual guarded callers, prevention of
legacy website-token issuance/intake for Meta sources, exact source binding
and role proof, field mapping and polling/backfill from the real form,
provider delivery test and owner release approval.
