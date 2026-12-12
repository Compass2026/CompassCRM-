# Mobile callbacks from call history

A client-scoped callback uses the stored customer number on an existing call.
The service first calls the configured business mobile with the owned business
number as caller ID. The recipient must answer and press 1 before Twilio dials
the customer using that same business caller ID. Voicemail, other keys and a
12-second confirmation timeout do not call the customer. No browser audio or
microphone permission is required. This flow does not request recording or
change consent, recordings, SMS or incoming routing.

Apply `20261212010042_mobile_call_callbacks.sql`; deploy `client-mobile-callback`
and the matching `client-phone`, then the app. Both functions authenticate
internally. The new webhook checks the account signature against the exact
public URL, the saved mobile and customer numbers, and parent/child identities.
Leave `mobile_callback_enabled` false until the client's forwarding mobile and
owned voice number are verified. Enable it only for the controlled pilot.

A service-only reservation RPC rechecks active membership, source-call and lead
ownership, voice setup, and number validity. It locks the client, deduplicates
request IDs, allows one unfinished callback per client, and limits starts to
three per minute. All callback columns stay on the existing service-only call
table. Destinations and caller ID never come from user-submitted phone strings.
The mobile acceptance webhook rechecks current membership and enabled setup.

Twilio call creation is never automatically repeated after an uncertain result.
A later signed callback can bind the provider ID and finish the request. If the
provider never supplies an ID, support must verify the provider record before
clearing an uncertain reservation. Do not tell the user the call was not placed
merely because the request timed out.

Customer callbacks and Dial completion record the customer's call outcome;
parent/mobile completion cannot overwrite a missed customer call as answered.
Refresh calls also reads the provider's exact parent/child records when needed.
Completed history cannot be downgraded by delayed progress updates. A customer's
voicemail still counts as answered. The mobile and customer legs are billed by
the provider; durations describe the provider connection, not guaranteed talk time.

Verification includes full migration replay and RPC access/ownership/dedup tests,
signed webhook and wrong-parent tests, press-1/decline/timeout behavior, uncertain
provider creation, and reconciliation. Live handset audio and displayed caller
ID require a real test: have the operator tap Call back on an internal test
call, answer the business call on their mobile, press 1, and confirm the tester
sees the business number and has two-way audio. Also test unanswered mobile and
customer calls. Do not place calls to customers as deployment checks.

Rollback: turn off `mobile_callback_enabled` and restore the prior client-phone
and UI. Keep the new webhook available for final statuses of calls already in
progress. The migration is additive; retain call history.
