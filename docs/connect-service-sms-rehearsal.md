# Compass Connect internal client-service SMS — draft rehearsal

This is an isolated review branch from the shared Connect product foundation,
not a migration, live endpoint, sender activation, or customer rollout. The
dedicated low-volume Compass client-service campaign was approved Dec 29.
Individual number registration and exact messaging-service sender association
after approval still require verification. No live number/SID, credentials,
messages, or customer data are seeded. Existing BHG client communications
and Compass Notifications routes, credentials, consent histories and
permissions are untouched.

## Scope and state

* A future owner-controlled binding is one internal Compass agency scope —
  separate from the canonical Sales pipeline and separate from client tenants.
  Unknown incoming numbers are inbox records for human triage, not automatically
  prospects, consent, a customer record, or an attribution event. Synthetic
  isolation tests use a second binding solely as a negative control.
* The adapter in `supabase/functions/connect-service-sms/handler.ts` has no
  deployed index, schedule or config. It accepts only signed scalar form POSTs;
  exact configured HTTPS callback URL, account, MessagingServiceSid, number,
  direction, trusted URL path/query, and subaccount token are checked. Every
  posted parameter is passed to the official validator at the eventual entry
  point. Tests use the existing Twilio SDK dev dependency. No app-side automatic
  reply. Missing/mismatched identity fails closed. The eventual status webhook
  payload must be verified to include the required fields; otherwise keep held
  and perform secure provider reconciliation rather than relaxing identity.
* `tests/fixtures/connect-service-sms.sql` is explicitly a sandbox rehearsal.
  SQL RPCs repeat binding checks under a lock, preserve inbound MessageSid once
  per binding (conflicting duplicate refuses), separate written evidence from
  transport state, record each exact delivery event once, and keep conflicting
  terminal receipts visible, including receipts earlier than the REST response.
  The service role cannot directly read/write tables; only explicit rehearsal
  RPCs. Internal agency admin role is checked against the existing team
  membership in the DB. No other client, staff or unauthenticated inbox access.
* STOP and provider error 21610 clear current written app consent and block
  transport. START is transport-only when confirmed by Twilio; verified new
  written evidence with actual timestamp strictly after STOP is mandatory.
  HELP is recorded and never interpreted as permission. This is deliberately
  **not** the legacy 0063 client START behavior. A duplicate STOP receipt cannot
  overwrite subsequent consent. No cold, marketing, broadcast or automated
  sender is authorized under the service campaign.
* Manual approval is for exact stored message/recipient/actor and current
  written-consent receipt. Claim atomically rechecks actual sender verification,
  explicit outbound enable (false by default), consent and actor. Any claim is
  one-shot, including crashes/ambiguous responses; no automatic retry or guessing
  whether Twilio accepted. Early status callbacks attach only by exact scoped
  provider SID/remote number; conflicting terminal outcomes remain reviewable.
  Unmatched receipts without verified provider SID do not count as delivery
  and cannot trigger automated retry. A STOP after claim but before external
  dispatch remains a real transport race: Twilio blocking plus consent
  recheck immediately before dispatch must be exercised before production.
  No actual provider instance is wired.

## Remaining before deployment

1. Independently review fixture SQL against exact schema and security model.
   Real migration and canonical agency identity binding require the flagship
   launch release decision. No migration files or function deployment changes
   are included here.
2. Add a protected internal Compass Connect Inbox view over the admin RPC,
   explicit review/attach to existing canonical contact/prospect if authorized
   (never duplicate the Sales pipeline), and private audit/evidence review.
   No public or customer portal route should see the internal agency inbox.
3. Verify campaign and exact sender association in Twilio Console with
   approved use case, registration and Advanced Opt-Out. Keep phone number
   receive-only until approval, and store newly needed credential securely via
   the existing Vault workflow after separate authorization; no secret in code.
4. Verify exact callback route and provider callback fields in a controlled
   test with explicit recipient/content approval. Configure only the dedicated
   service; never rewire BHG or Notifications. No managed callback or external
   recipient test has been authorized in this branch. Check delivery receipt,
   non-dispatch on failed consent, STOP/START/HELP, data retention and review UI.
5. After all gates pass, explicitly approve and enable the tightly scoped
   client-service manual send. No marketing or bulk scope changes.

Official provider references:
- https://www.twilio.com/docs/messaging/services
- https://www.twilio.com/docs/usage/webhooks/webhooks-security
- https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out
- https://www.twilio.com/docs/messaging/twiml
