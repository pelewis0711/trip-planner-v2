-- Account-scoped welcome tour preference. Existing users are offered the tour
-- once after release; completing or skipping it records the same dismissal.
-- Keep the existing own-row SELECT/UPDATE policies and all setup values.
alter table public.user_settings
  add column if not exists tutorial_dismissed_at timestamptz;

comment on column public.user_settings.tutorial_dismissed_at is
  'When this account completed or skipped the welcome tutorial. Replay does not reset it.';
