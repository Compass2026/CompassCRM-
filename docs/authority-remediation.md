# Authority Engine review, December 26, 2026

**Hold production.** This is a draft branch. The baseline is 5c78f3f. All changed rows below refer to [a707c2c](https://github.com/Compass2026/CompassCRM-/commit/a707c2c648992cecefca4f526e9f7d21c73603d0). An open row has no implementation commit or passing acceptance test. Partial rows still block their release stage. No live external write was used to test these changes.

## Test evidence

- Publisher and calendar tests ran with `node --experimental-strip-types --test tests/post-publisher-*.test.mjs tests/authority-calendar.test.mjs`. Output was 116 passed, 0 failed, 0 skipped. Strict TypeScript checking of the handler passed.
- The PostgreSQL 17 sandbox ran `scripts/test-portal-sandbox.sh` with a loopback port substituted for the local socket. Exit status was 0. Negative tests deliberately reject unsafe operations. The V3 fixture now uses the real eligibility checks, 50 fictional keywords, verified accounts and service data. Legacy replica-mode fixtures explicitly supply the package normally created by onboarding.
- Run `bash scripts/test-authority-retry.sh` with TEST_REEL pointing at a fictional vertical MP4 and FAKETIME_LIB pointing at libfaketime.so.1. This uses disposable PostgreSQL, PostgREST and the real handler and store. Google, Zernio, auth and storage are simulated. The database clock is set to the scheduled test date. Output included `failed|Zernio 503: temporary outage`, `retry_scheduled|Attempt 2 of 3`, and two published records. The repeated tick made no additional post.
- Rehearsal restored public function definitions at all nine boundaries in an empty sandbox. Each corresponding file in `supabase/rollback` is for an unused release only. Apply individually in reverse installation order in an isolated database using a single transaction with ON_ERROR_STOP. Stop on mismatched definitions or operational data. Do not run these scripts to reverse active production work. The publisher requires the new due view, so resolve that dependency before any reversal. Function comparisons do not verify production parity, grants or data recovery.

## Findings

Publisher files are in `supabase/functions/post-publisher`. SQL identifiers below are suffixes of `supabase/migrations/20261226*.sql`. SQL tests are under `supabase/tests/sandbox`. JS tests are under `tests`.

| Finding | Change and test | Result and remaining work |
| --- | --- | --- |
| F1 | 190000, handler.ts, store.ts, zernio-path.ts. authority-retry.mjs and post-publisher-zernio.test.mjs F1 | Passed 503 recovery, independent client delivery in the same tick and per-post exception isolation. Retry requires unchanged approval and schedule. Manual intervention still requires reopening and fresh approval. Verify the operator journey in staging. |
| F2 | 213000 due view, store.ts, handler.ts, zernio-path.ts. post-publisher-zernio.test.mjs F2 and authority-retry.mjs | Passed 50 refused posts, 50 tasks and one healthy send with a simulated store. Passed 201 equal-time rows in a changing queue. Real PostgreSQL verified one refusal, suppression until task closure and a fresh block on premature closure. Repeat the 50-post case against staging. |
| F3 | authority-queue.ts, zernio-path.ts. post-publisher-zernio.test.mjs F3 and authority-retry.mjs | Passed unrelated malformed row, failed row, own ID exclusion and live collision. A genuine booking prevented upload. Test live calendar pagination read-only before deployment. |
| F4 | 213000. authority_package_eligibility.test.sql | Passed missing package and custom exclusion with no enrollment. Exact-name lookup seeds the e-commerce exclusion in the pending migration. Verify the intended client ID in staging. |
| F5 | 213000. authority_package_holds.test.sql | Partial. Direct month, week, Foundation dispatch, draft and scheduled paths tested. Resume planned a future week. Still need full worker coverage and proof of no catch-up after a multiweek pause. |
| F6 | Open | Confirm normal pause versus emergency stop before changing approved delivery. Provider bookings need explicit reconciliation. |
| F7 | Nine matching down files, 190000 through 213500 | Partial. Nine rehearsal comparisons passed. Main versus production function parity awaits separately authorized merges. |
| F8 | scripts/test-authority-retry.sh and authority-retry.mjs | Partial. MP4 bytes matched the fake upload. Failed upload, live storage, authorized test Page, playback, URL and duplicate check outstanding. |
| F9 | Open | Per-criterion grading and hard checks across deliverables still needed. |
| F10 | Open | Drive quotas from versioned package data. Test reduced and custom packages without changing billing. |
| F11 | 213000. authority_alerts.test.sql | Partial. Map-to-full upgrade and checklist passed. Admin controls and auditable changes outstanding. |
| F12 | Open | Verify each program and reopen checks only for the newly added program. |
| F13 | Open | Prove two ready programs continue while a third lacks a Page. Keep one billing client. |
| F14 | Open | Confirm backup identity and approval relay policy. Preserve worker and service-role refusal. |
| F15 | Open | Measure and test 100 sends within 15 minutes under provider limits. |
| F16 | Open | Test Monday and Wednesday 9 AM Central digests across daylight saving changes. |
| F17 | 213000. authority_shared_listing.test.sql | Passed. The three-brand report totals 10 excess slots once. |
| F18 | 213000. authority_shared_listing.test.sql | Partial. Fourth draft brand excluded. Still need approved reassignment of empty overflow when a second listing arrives. |
| F19 | Open | Review #191 before adding revision handling, campaign records and performance feedback. |
| F20 | 213000. authority_v3.test.sql and authority_package_eligibility.test.sql | Partial. Enrollment has a three-week Monday floor. Planner and idempotency tests passed. Still need explicit boundary, year-end and legacy held-slot cutover tests. |
| F21 | Open | Calendar collision checks do not import and lock external bookings in Compass. |
| F22 | Open | Verify current provider guidance and plan API migration separately from pilot work. |
| F23 | 213500, store.ts. authority_alerts.test.sql | Partial. Rollout history and incident text refresh passed. Weekly account checks and per-client transaction isolation remain. |
| Rank outage | 213500. authority_alerts.test.sql | Passed scheduled failure deduplication and refreshed error text. No backfill. Alert is pending deployment. Check DataForSEO payment status separately. |

## Release gates

1. With explicit approval, merge #255 into main. Check #257's base, diff and checks against updated main before merging it. Compare fresh main function definitions to production. Do not rerun installed 191527, 192214 or 194435.
2. Reconcile #170 destination checks, #191 revisions and #217 shared-listing cadence before rebasing #258. Resolve P0 and P1 acceptance gaps, including policy choices. Renumber pending migrations if needed to avoid applying 190000 out of order. Preserve their dependency order of 190000, 200000, 201000, 202000, 213000 and 213500 and retest rollback. Do not renumber installed migrations.
3. Only after review and approval, close superseded #254 and #256 and point #258 at main. Run a 48-hour staging rehearsal with a provider outage, malformed calendar row and paused client.
4. Obtain separate approvals for merge, pending migrations, publisher deployment from main and activation. Verify V3 remains off, compare schedules, hashes and Zernio IDs and observe two days of normal delivery before requesting a pilot.
5. Consider Lucas on a clear Monday after February 26, then Ginger. Keep broad enrollment off. Preserve Logic, custom service and deferred-client exclusions. No BHG restart until verification and a newly approved calendar.
