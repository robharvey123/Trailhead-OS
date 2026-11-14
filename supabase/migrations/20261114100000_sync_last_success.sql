-- ============================================================================
-- Sync last-success timestamps (usability pass, item 4). Idempotent.
--
-- Until now no sync recorded that it had finished cleanly, so a quiet run and
-- a broken one looked the same and the "Last synced" lines could not be
-- trusted. These three columns hold the last time each sync completed without
-- an auth or API failure, including a run that found nothing new.
--
-- Additive only: nullable, no default, no backfill, so no existing row is
-- rewritten. NULL means "no successful run recorded yet". Failures keep going
-- to google_tokens.needs_reconnect / auth_error / auth_error_at as before.
--
-- No RLS change: the columns inherit the row policies already on both tables,
-- and every write below is made with the service role.
-- ============================================================================

alter table public.google_tokens
  add column if not exists last_calendar_sync_at timestamptz,
  add column if not exists last_gmail_sync_at timestamptz;

comment on column public.google_tokens.last_calendar_sync_at is
  'Last time the calendar sync finished for this account with no auth or API failure. Written by syncAllGoogleAccounts() in lib/google/calendar.ts, which both /api/cron/calendar-sync and the manual /api/calendar/sync call.';
comment on column public.google_tokens.last_gmail_sync_at is
  'Last time the mail sync finished with no auth or API failure. Written by syncMailbox() in lib/google/gmail-sync.ts on the account it reads mail with (the newest one), from both /api/cron/gmail-sync and the manual /api/gmail/sync.';

alter table public.os_company_settings
  add column if not exists granola_last_sync_at timestamptz;

comment on column public.os_company_settings.granola_last_sync_at is
  'Last time the Granola meeting sync finished without an API failure or a rate limit. Written by syncGranolaMeetings() in lib/granola-sync.ts on the key = ''default'' row, from both /api/cron/granola-sync and the Meetings page "Sync now".';
