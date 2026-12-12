-- ============================================================================
-- Messaging bridge: live WhatsApp chats into the CRM through a self-hosted
-- WAHA server (free, WhatsApp Web as a linked device), with LinkedIn
-- and Instagram able to plug in later on the same tables.
--
-- messaging_accounts    one row per connected account (the WhatsApp number, later
--                       a LinkedIn login or an Instagram account) on the bridge.
-- messaging_identities  one row per person seen on a channel: phone key for
--                       WhatsApp, provider id otherwise. contact_id set = this
--                       person is a CRM contact (matched by phone or linked by
--                       hand); null = unmatched. Unmatched chats store no message
--                       text, only who and how many, so Rob can link or ignore.
--
-- WhatsApp messages land in the existing whatsapp_* tables (the CRM Activity
-- feed already reads them) with source 'live_bridge' and owner_only = true.
-- owner_only rows are visible to the owner role only: not admin, not employee,
-- not the Sales Lead or Team seats. Imports keep owner_only = false and behave
-- exactly as before.
--
-- Idempotent: safe to run twice.
-- ============================================================================

-- Owner check (first created by the personal finance migration; repeated so
-- this file stands alone).
create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_user_role() = 'owner', false);
$$;

-- Last 10 digits of a phone number: the match key. '07700 900123',
-- '+44 7700 900123' and '447700900123@s.whatsapp.net' all give '7700900123'.
create or replace function public.phone_key(p text)
returns text language sql immutable as $$
  select case
    when length(regexp_replace(coalesce(split_part(p, '@', 1), ''), '\D', '', 'g')) >= 9
      then right(regexp_replace(split_part(p, '@', 1), '\D', '', 'g'), 10)
    else null
  end;
$$;

create index if not exists idx_contacts_phone_key on public.contacts (public.phone_key(phone));

-- Contacts whose phone matches any of the keys. Called by the webhook with the
-- service role; not granted to signed-in users.
create or replace function public.contacts_by_phone_keys(keys text[])
returns table (id uuid, name text, account_id uuid, key text)
language sql stable set search_path = public as $$
  select c.id, c.name, c.account_id, public.phone_key(c.phone) as key
  from contacts c
  where c.phone is not null
    and public.phone_key(c.phone) = any(keys)
  order by c.created_at asc;
$$;
revoke all on function public.contacts_by_phone_keys(text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Accounts on the bridge
-- ---------------------------------------------------------------------------
create table if not exists public.messaging_accounts (
  id                  uuid primary key default gen_random_uuid(),
  provider            text not null default 'waha' check (provider in ('waha', 'unipile')),
  channel             text not null check (channel in ('whatsapp', 'linkedin', 'instagram')),
  external_account_id text unique,          -- WAHA session name ('default'); provider account id for later channels
  label               text,                 -- 'WhatsApp +44 7700 900123'
  handle              text,                 -- phone number / username on the channel
  self_provider_id    text,                 -- the account's own id on the channel, to tell sent from received
  status              text not null default 'pending'
                        check (status in ('pending', 'connected', 'reconnect', 'error', 'disconnected')),
  status_detail       text,
  connected_by        uuid references auth.users(id) on delete set null,
  last_event_at       timestamptz,
  last_backfill_at    timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_messaging_accounts_channel on public.messaging_accounts (channel, status);

drop trigger if exists messaging_accounts_updated_at on public.messaging_accounts;
create trigger messaging_accounts_updated_at
  before update on public.messaging_accounts
  for each row execute function update_workspace_updated_at();

-- ---------------------------------------------------------------------------
-- People seen on a channel
-- ---------------------------------------------------------------------------
create table if not exists public.messaging_identities (
  id              uuid primary key default gen_random_uuid(),
  channel         text not null check (channel in ('whatsapp', 'linkedin', 'instagram')),
  identifier      text not null,            -- phone key (WhatsApp) or provider id
  provider_id     text,                     -- raw id on the channel, e.g. 447700900123@s.whatsapp.net
  display_name    text,
  phone           text,                     -- '+447700900123' when known
  contact_id      uuid references public.contacts(id) on delete set null,
  matched_by      text check (matched_by in ('phone', 'manual')),
  ignored         boolean not null default false,
  account_id      uuid references public.messaging_accounts(id) on delete set null,
  last_chat_id    text,                     -- chat id on the bridge, used to pull history when linked
  message_count   integer not null default 0,
  last_seen_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (channel, identifier)
);

create index if not exists idx_messaging_identities_contact on public.messaging_identities (contact_id);
create index if not exists idx_messaging_identities_unmatched on public.messaging_identities (channel, last_seen_at desc) where contact_id is null and not ignored;

drop trigger if exists messaging_identities_updated_at on public.messaging_identities;
create trigger messaging_identities_updated_at
  before update on public.messaging_identities
  for each row execute function update_workspace_updated_at();

alter table public.messaging_accounts enable row level security;
alter table public.messaging_identities enable row level security;

drop policy if exists messaging_accounts_owner on public.messaging_accounts;
create policy messaging_accounts_owner on public.messaging_accounts for all to authenticated
  using (is_owner()) with check (is_owner());

drop policy if exists messaging_identities_owner on public.messaging_identities;
create policy messaging_identities_owner on public.messaging_identities for all to authenticated
  using (is_owner()) with check (is_owner());

-- ---------------------------------------------------------------------------
-- WhatsApp tables: live bridge source, owner-only rows, participant phone
-- ---------------------------------------------------------------------------
alter table public.whatsapp_conversations add column if not exists owner_only boolean not null default false;
alter table public.whatsapp_messages add column if not exists owner_only boolean not null default false;
alter table public.whatsapp_participants add column if not exists wa_id text;
create index if not exists idx_wa_participants_wa_id on public.whatsapp_participants (conversation_id, wa_id);

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_source_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_source_check
  check (source in ('business_api', 'history_backfill', 'manual_import', 'personal_export', 'cowork_capture', 'live_bridge'));

drop policy if exists whatsapp_conversations_employee_rw on public.whatsapp_conversations;
create policy whatsapp_conversations_employee_rw on public.whatsapp_conversations for all to authenticated
  using (is_employee() and (not owner_only or is_owner()))
  with check (is_employee() and (not owner_only or is_owner()));

drop policy if exists whatsapp_messages_employee_rw on public.whatsapp_messages;
create policy whatsapp_messages_employee_rw on public.whatsapp_messages for all to authenticated
  using (is_employee() and (not owner_only or is_owner()))
  with check (is_employee() and (not owner_only or is_owner()));

-- Participants follow their conversation (the subquery runs under the
-- conversation policy above).
drop policy if exists whatsapp_participants_employee_rw on public.whatsapp_participants;
create policy whatsapp_participants_employee_rw on public.whatsapp_participants for all to authenticated
  using (is_employee() and exists (select 1 from public.whatsapp_conversations c where c.id = conversation_id))
  with check (is_employee() and exists (select 1 from public.whatsapp_conversations c where c.id = conversation_id));
