# 30-day shared Google profile trial

Draft only. No rows, publisher permissions, approvals, schedules, jobs, client IDs or customer copy ship with this release. This bounded exception uses existing weekly v2 slots before any V3 cutover. A one-week transition is described below. Do not activate V3 on the trial dates. The template requires one shared verified location and the three exact program slugs. Per-account approval is mandatory.

## Release order

1. Review the private packet with the account owner. Resolve photo rights and service URLs. Save the decision reference separately. Wait for final approval of the revised dated batch before reserving slots.
2. Review the code with the upstream changes. Verify migration history, test in a sandbox and deploy the matching publisher and database before enabling anything. Keep the pilot disabled. Do not replay an existing migration. Confirm the new calendar read can enumerate the entire provider schedule for the exact account and location, including provider post IDs and timestamps. Any uncertainty blocks release.
3. Compare the complete CRM schedule and independent provider bookings again. Reconcile any intervening worker slots with the owner. Do not retire or move existing slots or posts. Reserve before the legacy planner fills the same weeks. If a booking now exists, the reservation aborts. A changed start date needs a regenerated packet and renewed approval.
4. In a reviewed, privileged transaction call reserve_gbp_windows with the verified client, account and owner UUIDs, first Monday, approval reference and the private JSON array exported from the packet. Reconcile all 66 rows and their slots before committing. Each row contains day, slug, hour, term, topic, caption and url. The separate image brief is advisory. Never store the customer packet in the repository.
5. After a separate release decision, enable the exact pilot only and use the usual account verification and publisher settings. Use the assigned site, topic, approved keyword, final caption, Learn More link and distinct rights-cleared media. Retain original review history. The ordinary draft workflow must link each new post to its existing reserved item. Do not bulk approve, reuse images, substitute another site or repurpose old drafts.
6. A signed-in teammate grades the final linked in-review post via gbp_window_grade with its ID, score and evidence. Only the named owner can use social_post_approve_and_schedule for the exact due timestamp. The standard 10 AM calendar is not the pilot scheduler. A change to any reviewed input needs renewed QA and approval. Require a successful publisher preflight, real media, fresh health and an empty external window. Observe the first day before approving subsequent days.

## Transition on December 28, 2026

A December 28 start requires the monthly plan through January 3 and the first weekly assignment on January 4. Keep both unchanged. For this start only, the private packet must also specify the three exact December 30 monthly placeholder IDs in the corresponding rows as `reuse_item`. Verify all three are pristine before release. Reuse them only on their existing date and site, keeping their monthly sequence. The other 12 first-week slots are additional manually planned work. Any other overlap, changed placeholder, existing draft, booking or open task stops the transaction. Confirm 63 new items and three reused items. Keep the pilot disabled until sign-off. No changes to global capacity or planner defaults.

## Operation

The pilot uses 08:00, 12:00 and 16:00 America/Chicago. Check four full hours between actual releases. The next tick may retry within 30 minutes. Uncertain or unexpected provider entries, missing receipts, stale slots and active conflicts go to review. Read back the first provider ID and live URL before counting delivery. Use the existing publisher for all sends and reconciliation.

Disable only the pilot to stop new dispatch. Preserve pending provider receipts and externally booked work. Review failed, late or held posts individually. No automatic extension, backfill or approval. The last two weekdays in the 30-day calendar have the same windows. The exception applies only to the 66 reserved IDs. Normal weekly capacity applies to every other slot.

At days 7, 14, 21 and 30 group window slots by brand and join their plan items and social posts. Count a live URL and platform ID as verified. Record Google rejections separately from transport failures. Compare GA4 sessions, inquiries and calls with the previous 30 days. Shared listing activity is account-level unless there is attribution evidence. Do not count unknowns as zero.
