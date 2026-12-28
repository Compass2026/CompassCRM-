# Compass Connect 1.0 communications pilot

Use the existing client workspace. No schema change, number purchase, new user, routing change or automatic message is part of this patch. Changes to shared handlers should be tested with a second isolated tenant before release.

## Release procedure

1. Record the currently deployed app and function versions. Run the communication suites and the CRM validation workflow. Confirm an unrelated client cannot read or send on the pilot client's threads.
2. Release the reviewed client-mailbox and client-phone bundles through the normal function deployment process. The second includes the mobile callback reconciliation helper. Preserve existing JWT settings, credentials, provider routes, and worker schedules. Release the portal components together. Loading existing mail remains independent from sending.
3. Verify draft saving and refresh with sending paused. Edit a draft, refresh the thread, and confirm unsaved text is intact. A direct send request must still fail while sending is off. Test the existing production flow on desktop and mobile using designated internal contacts only.
4. Keep activation and deployments separate. Store redacted outcomes and timestamps on the pilot task. Log provider events separately from recipient confirmation. No message bodies, reply tokens, credentials or customer addresses in the task log.

## Controlled checks

- **Email.** Confirm the exact sender, verified subdomain, receiving permission and signed events. Check the original controlled message for delivery and its reply for one matching record on the same client and thread. If the round trip already passed, use that evidence. Do not send a second copy. Only authorize normal sending after the client-specific release decision. The regular website form recipient stays unchanged.
- **Customer SMS.** Check number capability, active messaging service, verification, contact match and recorded permission. Test one approved conversation in both directions. Use sandbox fixtures for STOP, missing consent, duplicate requests, repeat customers, and unrelated tenants. Never grant consent from the presence of a phone number.
- **Owner alerts.** Check the separate notification sender directly with the provider. Require confirmed sender approval, current owner consent, authorized test delivery and recipient confirmation before enabling this client. Verify only a newly submitted eligible test inquiry can trigger an alert. Never retry or requeue historical blocked jobs. Recheck ordinary form email on all three sites.
- **Calls.** With an approved test pair, verify screening, inbound forwarding, business caller ID, pressing 1, decline, busy and missed calls. Verify the original lead and callback duration after refresh. Do not repeat a call with an unknown outcome. Browser recording is a separate consent-based flow. The cellular forwarding and mobile callback handlers do not request recording. Keep both routes unchanged. If recording is later requested, review a separate opt-in flow that continues unrecorded on decline or timeout and test recording retrieval and retention before rollout.

## Rollback

Restore the previous portal deployment and redeploy the recorded prior client-mailbox and client-phone bundles. No data rollback is required. If outbound activation was separately approved, restore the prior sending switches for this pilot if delivery is unsafe. Preserve inbox history and blocked jobs. Do not resend uncertain messages or redial calls during recovery.
