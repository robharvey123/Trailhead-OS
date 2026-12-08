-- Per-person Google: each login connects its own Google Workspace account.
--
-- google_tokens.user_id     who the connection belongs to
-- email_logs.mailbox_user_id whose mailbox a synced message came from
--
-- Privacy (agreed with Rob 2026-12-08): each Inbox is private to its owner.
-- A message linked to a contact also shows on that contact for anyone who can
-- see the contact. Owner/admin keep their own mailbox, legacy rows (no owner)
-- and other admins' mail; a seat's unlinked mail is hidden from them.
--
-- Idempotent. Run after 20261208120000_team_pages.sql.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
alter table public.google_tokens add column if not exists user_id uuid references auth.users(id) on delete cascade;
create index if not exists idx_google_tokens_user on public.google_tokens (user_id);

-- Every existing connection is Rob's (the owner).
update public.google_tokens
set user_id = (select id from public.profiles where role = 'owner' order by created_at limit 1)
where user_id is null;

-- default auth.uid(): a row a signed-in person writes (Send from the Inbox) is
-- theirs. Service-role writes (cron sync sets it explicitly; MCP sends as Rob)
-- leave it null, which reads as the owner's shared mailbox.
alter table public.email_logs add column if not exists mailbox_user_id uuid references auth.users(id) on delete cascade;
alter table public.email_logs alter column mailbox_user_id set default auth.uid();
create index if not exists idx_email_logs_mailbox on public.email_logs (mailbox_user_id, message_at desc);

update public.email_logs
set mailbox_user_id = (select id from public.profiles where role = 'owner' order by created_at limit 1)
where mailbox_user_id is null;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.user_is_seat(p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = p_user and role in ('sales', 'team'))
$$;

-- True when the caller can see the contact (RLS on contacts decides).
create or replace function public.email_contact_visible(p_contact uuid)
returns boolean
language sql stable security invoker set search_path = public
as $$
  select p_contact is not null and exists (select 1 from public.contacts c where c.id = p_contact)
$$;

-- ---------------------------------------------------------------------------
-- email_logs policies
-- ---------------------------------------------------------------------------
drop policy if exists email_logs_admin_rw on public.email_logs;
create policy email_logs_admin_rw on public.email_logs for all to authenticated
  using (
    public.is_admin() and (
      mailbox_user_id is null
      or mailbox_user_id = auth.uid()
      or contact_id is not null
      or not public.user_is_seat(mailbox_user_id)
    )
  )
  with check (public.is_admin());

-- Ceiling for seats: own mailbox, or mail linked to a contact they can see.
drop policy if exists email_logs_deny_sales on public.email_logs;
create policy email_logs_deny_sales on public.email_logs as restrictive for all to authenticated
  using (not public.is_sales() or mailbox_user_id = auth.uid() or public.email_contact_visible(contact_id))
  with check (not public.is_sales() or mailbox_user_id = auth.uid());

drop policy if exists email_logs_seat_own on public.email_logs;
create policy email_logs_seat_own on public.email_logs for all to authenticated
  using (public.is_sales() and mailbox_user_id = auth.uid())
  with check (public.is_sales() and mailbox_user_id = auth.uid());

drop policy if exists email_logs_seat_linked on public.email_logs;
create policy email_logs_seat_linked on public.email_logs for select to authenticated
  using (public.is_sales() and public.email_contact_visible(contact_id));

-- google_tokens stays admin-only through RLS: seats never read token rows.
-- Their connection status is read server-side with the service role.

-- ---------------------------------------------------------------------------
-- Calendar: a meeting two people are invited to has the same Google event id
-- in both calendars, so the link row is unique per connection, not globally.
-- ---------------------------------------------------------------------------
alter table public.gcal_sync drop constraint if exists gcal_sync_gcal_event_id_key;
create unique index if not exists gcal_sync_token_event_key on public.gcal_sync (google_token_id, gcal_event_id);
create index if not exists idx_gcal_sync_gcal_event_id on public.gcal_sync (gcal_event_id);

-- Calendar events pulled from a seat's Google calendar are theirs (user_id).
-- Rob's calendar keeps everything except seats' own events.
drop policy if exists calendar_events_employee_rw on public.calendar_events;
create policy calendar_events_employee_rw on public.calendar_events for all to authenticated
  using (public.is_employee() and (user_id is null or user_id = auth.uid() or not public.user_is_seat(user_id)))
  with check (public.is_employee());
