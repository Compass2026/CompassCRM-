-- No enrollment or recording changes without an explicit per-client release.
alter table public.client_voice_settings add column spoken_permission_enabled boolean not null default false;
alter table public.client_voice_calls add column customer_permission_prompt text
  check (customer_permission_prompt in ('spoken-v1','keypad-v1')),
  add column customer_permission_result text
  check (customer_permission_result in ('accepted','not_granted'));
