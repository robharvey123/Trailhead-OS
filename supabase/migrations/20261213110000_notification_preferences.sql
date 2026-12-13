-- ============================================================================
-- Notification preferences: new-email push off by default.
--
-- The app reads profiles.notification_settings over the defaults in
-- lib/push/categories.ts, so new categories (payments, invoice activity,
-- growth) need no column change. This only:
--   1. turns "New emails" push off for everyone who has it stored as on
--      (it was stored as true whenever any other toggle was saved), and
--   2. makes the column default match the app defaults for new users.
-- Anyone can turn emails back on in Settings > Notifications.
-- Idempotent / re-runnable.
-- ============================================================================

update profiles
   set notification_settings = coalesce(notification_settings, '{}'::jsonb) || '{"push_new_email": false}'::jsonb
 where coalesce((notification_settings ->> 'push_new_email')::boolean, true) = true;

alter table profiles
  alter column notification_settings set default '{
    "push_reminders": true,
    "push_task_assigned": true,
    "push_payments": true,
    "push_invoices": true,
    "push_quotes": true,
    "push_growth": true,
    "push_new_email": false,
    "email_reminders": true
  }'::jsonb;
