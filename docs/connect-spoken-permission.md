# Spoken permission pilot proposal

This is a review draft. Existing keypad behavior is the default. No call route should infer permission from silence, a greeting, continued participation or an announcement alone.

## Customer experience

The spoken-v1 prompt asks whether the call may be recorded and transcribed to help with the inquiry. The disclosure plays in full before speech collection. The provider processes the reply to return text and a confidence score. Compass stores a version and decision alongside existing call metadata, without adding the raw speech reply or a recording of the permission prompt.

Only an exact English yes, ignoring case, surrounding whitespace and a trailing period or exclamation mark, with a provider score of at least 0.90 qualifies. This is a conservative product setting. Recognition can still be incorrect. Missing scores, unclear answers, mixed input, refusal or silence continue without recording. Business keypad choices remain in place on mobile. The ordinary browser call path retains its existing business controls.

## Release review

Review the wording, speech processing, provider data handling, retention, participant locations, evidence requirements and how to withdraw consent with counsel. Where a recorded announcement is required, this version does not supply it. For mobile calls, stop the conversation and reconnect unrecorded on withdrawal if a live stop control is unavailable. Do not treat speech recognition as proof of legal compliance.

After approval apply the additive migration before the handler release. Deploy the incoming, mobile callback and browser voice handlers together with recording-permission.ts, keeping callback signatures and routing unchanged. Enable only on a reviewed test workspace. Test refusals, silence, noise, affirmative responses, mixed phrases, a settings change, wrong signatures, playback and expiry with consenting participants. Verify the voice service supports speech recognition in the called-party screening step. Switch spoken_permission_enabled off to restore the existing keypad prompts.
