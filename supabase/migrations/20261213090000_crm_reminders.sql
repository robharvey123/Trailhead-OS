-- CRM follow-up reminders.
--
-- A reminder is an ordinary task (engagement_tasks) linked to a contact or
-- account, with a time to nudge you. remind_at is when the nudge fires;
-- reminded_at is stamped by the /api/cron/reminders job once the browser
-- notification, bell notice and email have gone out, so each reminder fires
-- once. Snoozing sets a new remind_at and clears reminded_at.
--
-- Idempotent: safe to re-run. Run in the Supabase SQL editor.

alter table public.engagement_tasks
  add column if not exists remind_at timestamptz,
  add column if not exists reminded_at timestamptz;

-- The cron's "what is due now" lookup.
create index if not exists engagement_tasks_remind_due_idx
  on public.engagement_tasks (remind_at)
  where remind_at is not null and reminded_at is null;

-- Upcoming reminders for the dashboard and contact pages.
create index if not exists engagement_tasks_remind_at_idx
  on public.engagement_tasks (remind_at)
  where remind_at is not null;
