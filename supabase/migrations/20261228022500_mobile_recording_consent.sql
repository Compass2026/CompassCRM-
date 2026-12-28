-- Separate, default-off consent flow. Existing voice authorization and retention still apply.
alter table public.client_voice_settings add column mobile_recording_enabled boolean not null default false;
alter table public.client_voice_calls add column mobile_first_consent_at timestamptz;
comment on column public.client_voice_calls.mobile_first_consent_at is
  'First affirmative digit on the parent leg (caller on forwards, operator on callbacks). Recording requires separate acceptance on the dialed leg.';
