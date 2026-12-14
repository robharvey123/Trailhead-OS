-- ============================================================================
-- LinkedIn messages into the CRM through a private Chrome extension in Rob's
-- own Chrome (his session, his IP). The extension reads the LinkedIn inbox and
-- posts batches to /api/webhooks/linkedin with a bridge token made in
-- Settings > Integrations > LinkedIn.
--
-- LinkedIn chats reuse the chat tables the WhatsApp bridge writes
-- (whatsapp_conversations / _participants / _messages), told apart by the new
-- channel column, so contact and account Activity read them with no new
-- reader. Keys: wa_chat_id 'li:<conversation urn>', wa_message_id 'li:<urn>'.
-- Rows are owner_only like the WhatsApp bridge.
--
-- People are matched on contacts.linkedin_url: the vanity slug
-- (linkedin.com/in/jane-smith) or the member id (linkedin.com/in/ACoAA...).
--
-- Idempotent: safe to run twice.
-- ============================================================================

-- Chat tables: which channel a conversation is on.
alter table public.whatsapp_conversations add column if not exists channel text not null default 'whatsapp';
alter table public.whatsapp_conversations drop constraint if exists whatsapp_conversations_channel_check;
alter table public.whatsapp_conversations add constraint whatsapp_conversations_channel_check
  check (channel in ('whatsapp', 'linkedin'));

-- Bridge accounts: the Chrome extension is a provider; it signs in with a token.
alter table public.messaging_accounts drop constraint if exists messaging_accounts_provider_check;
alter table public.messaging_accounts add constraint messaging_accounts_provider_check
  check (provider in ('waha', 'unipile', 'extension'));
alter table public.messaging_accounts add column if not exists bridge_token_hash text;
alter table public.messaging_accounts add column if not exists sync_state jsonb not null default '{}'::jsonb;
create unique index if not exists idx_messaging_accounts_token on public.messaging_accounts (bridge_token_hash) where bridge_token_hash is not null;

-- People: profile matches, and a flag asking the extension for a chat's history.
alter table public.messaging_identities drop constraint if exists messaging_identities_matched_by_check;
alter table public.messaging_identities add constraint messaging_identities_matched_by_check
  check (matched_by in ('phone', 'manual', 'profile'));
alter table public.messaging_identities add column if not exists profile_url text;
alter table public.messaging_identities add column if not exists headline text;
alter table public.messaging_identities add column if not exists history_requested_at timestamptz;

-- The profile key of a LinkedIn URL: the part after /in/, lower case.
-- 'https://www.linkedin.com/in/Jane-Smith-123/?x=1' gives 'jane-smith-123'.
create or replace function public.linkedin_key(u text)
returns text language sql immutable as $$
  select nullif(lower(substring(coalesce(u, '') from '/in/([^/?#]+)')), '');
$$;

create index if not exists idx_contacts_linkedin_key on public.contacts (public.linkedin_key(linkedin_url));

-- Contacts whose LinkedIn URL matches any of the keys (vanity slugs or member
-- ids, lower case). Service role only, like contacts_by_phone_keys.
create or replace function public.contacts_by_linkedin_keys(keys text[])
returns table (id uuid, name text, account_id uuid, key text)
language sql stable set search_path = public as $$
  select c.id, c.name, c.account_id, public.linkedin_key(c.linkedin_url) as key
  from contacts c
  where c.linkedin_url is not null
    and public.linkedin_key(c.linkedin_url) = any(keys)
  order by c.created_at asc;
$$;
revoke all on function public.contacts_by_linkedin_keys(text[]) from public, anon, authenticated;
