# Compass True North — reporting readiness

Internal agency administrator route: `/true-north`, accessible from the existing main rail beside Zero Day Progress. Expand a client, then a website/site, brand or business location and source. The active/launching full-service client roster comes from existing CRM records. Paused and offboarded clients are not enrolled; project holds remain unaffected. Compass internal is linked to its separately authorized owner-only workspace, not made accessible through this client ledger.

## One source of truth

Onboarding, Access, Citations, and native provider receipt records remain the source of actual setup/ownership and data. The new reporting review is a **different fact**: a human's readiness assessment of a specific reporting source, with a documented exact account and evidence, data-through date, baseline if established, and next action. Existing onboarding rows are linked by exact site or business location and are never auto-approved from an import. Stored parent-level evidence is labeled and does not establish current native access, brand-level visibility, or qualified leads. No data is backfilled as verified.

Status: not reviewed, missing, requested, partial/connected, blocked, verified, or reasoned not applicable. The UI downgrades dated verified evidence to stale based on the source cadence and review age; the ledger never rewrites prior evidence. Review updates append a revision; conflicts require refresh. The independent SQL guard checks admin/human session, active full-service client, scope ownership, relevant source scope and date constraints, and requires exact proof for verified status. SQL grants deny UPDATE/DELETE and deny anonymous/service-role access; all API writes are checked with the signed-in admin session. No publication, billing, access grants, client status or provider settings are affected.

## Release and verification

Migration `20270101200003_true_north_readiness_reviews.sql` is additive and seeds no rows. Test from current main, not an older deployment. Apply migration only after exact QA and separate production approval, then deploy the page. Check unauthenticated and non-admin routes, 13 client roster, actual site/brand/location matches, review save/reload, stale revision rejection, phone-width no overflow, and no changed onboarding/portal/billing/publishing records. Existing sources remain available if this UI is unavailable. Roll forward instead of deleting history. No data import or paid scan is enabled by this feature.

Private Google Drive process and dated progress: https://docs.google.com/document/d/1jDp2QEYiClGhukk-iN_WiFMwmUKkLIF8t7ypxmRcNHg/edit

## Local tests

`node --test tests/true-north-readiness.test.mjs tests/true-north-readiness-database.test.mjs tests/client-onboarding.test.mjs tests/client-onboarding-database.test.mjs`

`node tests/true-north-readiness-ui.mjs` after a local webpack build with synthetic Supabase URL `http://127.0.0.1:54321` and key `local-only`; the UI test uses fictional source and user fixtures, not a live service. Its REST gateway is a mock; PGlite independently tests the SQL permissions and schema.
