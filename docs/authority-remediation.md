# Phase 2 review for Claude

**Review only. Production remains on hold.** Compare [main to the candidate](https://github.com/Compass2026/CompassCRM-/compare/20708fdb3b37f4ce5602f7d4c69bb300319687d1...b6f7fd052d67c6b5b3fdaaea4428106202cb3b43). The stacked pull request still targets the integration branch pending Phase 3. The first parent is main after #255 and #257. The previous #258 tip is preserved as the other parent for auditability.

Review the actual code and rerun the tests with fictional data. Report severity, a reproducible case, file and line, expected and actual behavior, and remaining release blockers. Verify failure isolation, duplicate protection, program isolation, access checks, per-channel quotas, existing content protection and migration reversibility. Do not merge, run against production, contact a provider, change billing or activate V3. Treat existing approved content and Tyson’s external calendar through February 25 as reserved. No backfill, reassignment, new provider booking or automatic cancellation is authorized.

## Evidence

Phase 2 changes are in [b6f7fd0](https://github.com/Compass2026/CompassCRM-/commit/b6f7fd052d67c6b5b3fdaaea4428106202cb3b43). The earlier queue work is in [a707c2c](https://github.com/Compass2026/CompassCRM-/commit/a707c2c648992cecefca4f526e9f7d21c73603d0). All paths below refer to the candidate. SQL numbers are timestamp suffixes under `supabase/migrations`. SQL tests live under `supabase/tests/sandbox`. JS tests live under `tests`. Publisher files live under `supabase/functions/post-publisher`.

| Finding | Changed code and test | Observed result or gap |
| --- | --- | --- |
| F1 | 210000, 214100, handler.ts, zernio-path.ts, store.ts. authority-retry.mjs and post-publisher-zernio.test.mjs | Real PostgreSQL and PostgREST retried a mocked 503 and published another client in the same run. Repeat tick created no duplicate. Manual failed posts still require reopening and fresh approval. |
| F2 | 213000, handler.ts, store.ts, zernio-path.ts. Same tests | 50 overdue claims, 50 tasks, another client published. Closing a task prematurely created a new block. Unit test traversed 201 equal-time rows. |
| F3 | authority-queue.ts, zernio-path.ts. Same tests | Unrelated malformed rows, failed rows and own IDs did not consume the day. Live evidence blocked upload. Live provider pagination still needs staging. |
| F4 | 213000 and 214000. authority_package_eligibility.test.sql | No package or a custom exclusion prevented enrollment. Check the e-commerce exclusion resolves to the intended account before release. |
| F5 | 213000 through 214100 and Foundation worker instructions. authority_package_holds.test.sql and authority_package_eligibility.test.sql | Direct and automatic planning, Foundation dispatch, social and content claims, requests and writers respected the package hold. Missed weeks stayed empty on resume. The hosted Foundation routine was not run. |
| F6 | 214000 and 214100, store.ts, zernio-path.ts. authority-retry.mjs and post-publisher-zernio.test.mjs | Emergency stop blocked the claim. Clearing only the stop allowed the approved delivery with new work paused. A simulated stop after upload blocked creation. External schedules are separate and require reconciliation. |
| F7 | #255 and #257 on main, matching down files under supabase/rollback | Prior comparison found 525 identical function hashes and seven differences limited to comments or spacing. All 12 unused-installation rollback boundaries restored prior public function definitions in PostgreSQL 17. No recovery of live records attempted. |
| F8 | scripts/test-authority-retry.sh, authority-retry.mjs, post-publisher-zernio.test.mjs | Synthetic MP4 and mock upload byte match passed. Failed upload produced zero creates. **Open** until authorized live storage, exact Compass test Page, playback, URL and no duplicate are verified. |
| F9 | 214200, authority-criteria.tsx, authority-extra-grade.tsx, authority-extra-review.tsx and review pages. authority_v3.test.sql and authority_package_eligibility.test.sql | Raw score, self-approval, duplicate hash, typo and wrong market failed. Grade is 60 after hard checks plus 8 per criterion, with accuracy and rights mandatory. Typo rules are limited. Reel dimensions are checked in the browser and publisher. Full document and unslotted approval paths still need independent end-to-end testing. |
| F10 | 214000 and 214100. authority_package_eligibility.test.sql | A reduced future week produced 5 items and a report target of 5. An existing 13-item week stayed intact. No plan or override was created. Check mixed contract periods and already-planned weeks in staging. |
| F11 | 213000, 214000, authority-service-package.tsx and authority-controls.tsx. onboarding-ui.mjs and authority_alerts.test.sql | Browser passed assignment, exception, pause, resume, stop, release and attributed history. Map upgrade created package and checklist. |
| F12 | 214000 and 214100. authority_shared_listing.test.sql and authority_package_eligibility.test.sql | Owner directive alone failed. A fourth brand had no ready channel until verified. Verify location and site changes with real staging bindings. |
| F13 | 214000 and 214100. authority_shared_listing.test.sql | Two healthy Pages planned ten combined Facebook items. Missing Page generated a named task. Google rotated 2/2/1, five per site over three weeks across New Year. Multi-brand live sends remain untested. |
| F14 | 214200. authority_v3.test.sql | Separate human grader enforced. Backup field remains unassigned. Confirm Jennifer’s identity before configuration. No AI or service-role approval authority. An authenticated relay for an exact prior Tom decision is future work. |
| F15 | Open | Test 100 sends in 15 minutes within provider limits. |
| F16 | Open | Add Monday and Wednesday 9 AM Central digests and transition tests. |
| F17 | 213000 and 214100. authority_shared_listing.test.sql | Shared weekly target sums to five and overflow appears once. Agreed rotation eliminates excess planned slots. |
| F18 | 213000 and 214100. Same test | Draft brand excluded. No automatic reassignment. Second-listing reallocation still needs a separate reviewed workflow. |
| F19 | Open | Reuse #191 revision handling after independent review. No new duplicate correction mechanism. Campaign and performance feedback remain pending. |
| F20 | 213000 and 214100. authority_package_eligibility.test.sql | Three-Monday floor and preservation of a held V2 item. Further staging needed for V2 provider bookings. |
| F21 | Open | Provider collision checks do not import locked bookings. Reconcile external schedules before a pilot. |
| F22 | Open | Verify API transition guidance and plan migration separately. |
| F23 | 213500 and store.ts. authority_alerts.test.sql | History and refreshed incident details passed. Weekly account checks and separate client transactions remain pending. |
| Rank outage | 213500. authority_alerts.test.sql | Deduplication and new failure text passed. No production alert deployed or payment action taken. |

## Reproduction

- Run `scripts/test-portal-sandbox.sh` against disposable PostgreSQL 17. Full replay and access suite exited 0. Local harness used a loopback port instead of a Unix socket. Expected rejection tests intentionally print errors.
- Run `node --experimental-strip-types --test tests/post-publisher-*.test.mjs tests/authority-calendar.test.mjs`. 118 passed, 0 failed.
- Run `bash scripts/test-authority-retry.sh` with TEST_REEL set to a fictional 1080 × 1920 MP4 and FAKETIME_LIB pointing to libfaketime.so.1. The handler, store and database are real. Auth, storage and provider endpoints are simulated. The run recorded a 503, retry attempt 2, and two successful provider responses.
- Run `npm run test:onboarding-ui` with local PostgREST, PostgreSQL and Chromium. Nine browser checks passed, including mobile layout. TypeScript and scoped ESLint passed.
- On an empty clone, compare public function definitions before and after each matching down migration, newest first, one transaction each with ON_ERROR_STOP. Stop on drift or in-use data. This rehearsal does not establish production grant or data parity. Never reverse active work using these scripts.

## Decisions and release boundaries

- Keep BHG on hold pending verification and a separately approved calendar. Use five Google posts per week total on the shared listing. Keep independent site work and the single client relationship.
- Ordinary pauses protect approved deliveries. An emergency stops new V3 sends. Reconcile outstanding external jobs separately. Keep the global rollout disabled.
- Tom is primary and Jennifer is the designated backup. Assistants may relay only an exact recorded approval. No automatic or inferred approvals.
- Use edited client footage. Obtain authorization for an exact test Page and final MP4 before any live test.
- Keep current prices for a 30-day measurement period. Do not change billing. Hold Mad Hair website work pending Tyson’s confirmation of blog support. Triage the reported backlog into current, obsolete and duplicate items. No bulk archival before sign-off.
- Preserve explicit destinations from the #170 design. Review #191 separately. The seven-post proposal in #217 conflicts with the approved five-post cadence. All three PRs remain untouched.
- Keep installed 191527, 192214 and 194435 immutable. The independent native receipt migration 205210 is outside this branch. Pending 190000, 200000, 201000 and 202000 were renumbered to 210000, 210100, 210200 and 210300. Then come 213000, 213500, 214000, 214100 and 214200. Check actual migration history before staging.
- Phase 3 retargeting and any PR closures require separate approval. Verify the 48-hour staging run and compare approvals, IDs, holds and external bookings before considering a release. Keep #258 in draft. No pilot until separate authorization.
