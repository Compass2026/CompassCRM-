# Incoming cellular calls

`client-incoming-call` is an opt-in alternative to a forwarding-only TwiML
Bin. It saves the original caller and a visible inquiry before returning
forwarding instructions. Existing caller inquiries are reused; unknown and
withheld callers receive a phone inquiry. Withheld numbers cannot be called
back. No SMS consent, notifications, recordings or summaries are created.

Apply `20261211222347_incoming_call_forwarding.sql`, then deploy
`client-incoming-call` with gateway JWT verification off. The function verifies
Twilio's signature with the account's auth token against the exact public URL
on every route. Database writes resolve the client from the account and its
owned receiving number. The service-only RPC is denied to portal users.

Configure a dedicated `inquiry_sources` row with kind `phone_call`, an unused
source key and Vault secret name (no intake token is needed). Set the client's
`forward_source_id`, `forward_number`, and optional existing TwiML Bin
`forward_screen_url` in `client_voice_settings`. The default
`forward_business_id=false` preserves the customer's caller ID.

After testing existing/new callers and portal visibility, set
`forward_business_id=true` to display the owned receiving business number on
the forwarded leg. The recipient must save that number in their own phone's
contacts under the desired business-call label. It does not change CNAM.

Set the Twilio number's Voice URL to
`/functions/v1/client-incoming-call/incoming` (POST), with its former forwarding
TwiML Bin as VoiceFallbackUrl (POST). The fallback deliberately preserves the
original caller number because CRM logging might be unavailable. Review
provider errors if fallback is used. Do not rewrite SMS webhooks.

The child completed-event callback records `no-answer`, `busy`, `failed`,
`canceled` or `completed` against the parent call and inquiry. The Dial action
also records the result; duplicate callbacks cannot downgrade a terminal
record. Carrier voicemail counts as answered, as it did with the prior Bin.
The function retains the 30-second Dial timeout and existing spoken screen.

Verification: full-schema replay and database tests cover new/existing callers,
deduplication, destination ownership, anonymous numbers, unchanged consent and
notification queues, portal visibility and client isolation. Handler tests
verify signature rejection, original-number preservation, business caller ID,
failure fallback, missed/canceled callbacks and terminal-state preservation.
Use a live phone test to verify handset caller ID, audio and ringing separately.

The lead's Refresh calls action rechecks up to five unfinished incoming calls
with the client's scoped Twilio credentials. It uses the forwarded child leg,
validates account, parent and forwarding destination, and preserves terminal
callbacks that arrive during the refresh. Provider failure leaves saved history
intact and displays a warning. The UI shows progress and a completion timestamp.
Provider reads never disconnect calls or infer completion from elapsed time.

Rollback: restore the exact previous number routing. Keep recorded calls and
inquiries. Existing browser calling and text messages use their existing code.
