-- Gmail sync: scope every stored message to the Google connection that synced it.
--
-- 14 Dec 2026: a second Google account (connected for its calendar) started
-- syncing mail under the same person. Each mailbox's reconcile then asked
-- Gmail about the other mailbox's messages, got "not found" and moved them to
-- Trash, so the Inbox emptied. The sync now:
--   * syncs mail from one connection per person (earliest with mail_sync on),
--   * scopes reconcile/audit to email_logs.mailbox_token_id,
--   * re-checks every stored message against Gmail once a day (labels_checked_at),
--     which also brings back anything wrongly taken out of the inbox.
-- Idempotent.

alter table public.google_tokens
  add column if not exists mail_sync boolean not null default true;

alter table public.email_logs
  add column if not exists mailbox_token_id uuid references public.google_tokens(id) on delete set null,
  add column if not exists labels_checked_at timestamptz;

create index if not exists email_logs_mailbox_token_checked_idx
  on public.email_logs (mailbox_token_id, labels_checked_at nulls first);

-- Existing synced mail belongs to each person's earliest connection (the only
-- one that synced mail before today).
update public.email_logs e
set mailbox_token_id = (
  select g.id from public.google_tokens g
  where g.user_id is not distinct from e.mailbox_user_id
  order by g.created_at asc
  limit 1
)
where e.mailbox_token_id is null
  and e.gmail_message_id is not null;
