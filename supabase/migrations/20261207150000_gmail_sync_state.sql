-- Mail sync state: incremental Gmail sync with catch-up after outages.
--
-- google_tokens gets the Gmail history cursor and the last successful sync, so
-- the cron reads only what changed since the last run (new mail, read/archive
-- and star changes) and, when Google was disconnected for a while, catches up
-- from the last good sync instead of only looking back one day.
--
-- email_logs gets message_at (when the message was sent or received) so the
-- inbox lists mail in date order, not in the order it was ingested.
--
-- Idempotent: safe to run more than once.

alter table public.google_tokens
  add column if not exists gmail_history_id text,
  add column if not exists gmail_synced_at timestamptz,
  add column if not exists gmail_sync_error text,
  add column if not exists gmail_sync_error_at timestamptz;

alter table public.email_logs
  add column if not exists message_at timestamptz
  generated always as (coalesce(received_at, sent_at, created_at)) stored;

create index if not exists idx_email_logs_message_at on public.email_logs (message_at desc);

-- Duplicate of idx_email_logs_received_at.
drop index if exists public.idx_email_logs_received;
