# Compass Connect sales pilot

Apply the sales migration after the follow-up migration, before releasing the application. It adds a private history table, a scoped write function and a nullable projection on portal inquiries. The existing Connect pilot membership controls access. Verify the membership count before release. No leads are backfilled or reclassified.

## How counts work

- A lead has one current sales stage. Each explicit save appends a revision. Estimate sent appears as contacted in the older CRM. Won and lost map to closed. An old closed lead remains unclassified. An agency status change supersedes the current result and leaves the earlier revision in history.
- Estimate and agreed value are independent positive USD amounts. Open estimates sum only the Estimate sent stage. A win requires the agreed amount and a date. A loss requires a reason and date. Reopening restores any unfinished follow-up and removes the win from the current totals.
- Conversion counts current wins among all inquiries received in the selected Central month. Tests and repeat inquiries remain in this denominator. Booked work totals the latest active win per inquiry by outcome month, even for earlier leads. Corrections restate historical months. This does not represent collected payments.
- A repeated win for a matching email or normalized phone requires confirmation of a separate job. Different contact information can still describe the same job. No automatic merging. A stale revision or status needs a refresh.

## Acceptance and rollback

Run the isolated migration, portal permissions, sales and mobile CRM tests. Confirm the first live booking with the business before treating totals as verified. Do not create a fictional win in production. Keep recording, alerts, invoice and marketing controls unchanged. Roll back the app to the previous release if necessary, retaining revisions. The prior portal shows the underlying CRM stages.
