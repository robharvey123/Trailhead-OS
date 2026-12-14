-- Match CRM contacts to LinkedIn profiles.
--
-- linkedin_connections: Rob's 1st-degree LinkedIn network, read by the Chrome
--   extension (My Network list) or imported from LinkedIn's Connections.csv
--   export. Owner only.
-- contact_linkedin_suggestions: a possible profile for a contact from that
--   network. Sure matches are applied straight away (auto = true); the rest
--   wait for a yes or no in Settings > Integrations > LinkedIn.
-- No web search and no LinkedIn search: only people Rob is connected to.
--
-- Safe to run more than once.

create table if not exists public.linkedin_connections (
  id uuid primary key default gen_random_uuid(),
  profile_url text not null unique,
  public_id text,
  member_id text,
  first_name text,
  last_name text,
  full_name text,
  headline text,
  company text,
  position text,
  email text,
  connected_at timestamptz,
  source text not null default 'extension' check (source in ('extension', 'csv')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists linkedin_connections_member_idx on public.linkedin_connections (member_id);
create index if not exists linkedin_connections_email_idx on public.linkedin_connections (lower(email));

alter table public.linkedin_connections enable row level security;
drop policy if exists linkedin_connections_owner on public.linkedin_connections;
create policy linkedin_connections_owner on public.linkedin_connections for all to authenticated
  using (is_owner()) with check (is_owner());

create table if not exists public.contact_linkedin_suggestions (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  profile_url text not null,
  name text,
  headline text,
  source text not null default 'connections' check (source in ('connections')),
  confidence text not null check (confidence in ('exact', 'high', 'medium', 'low')),
  reason text,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  auto boolean not null default false,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (contact_id, profile_url)
);

create index if not exists contact_linkedin_suggestions_pending_idx
  on public.contact_linkedin_suggestions (created_at) where status = 'pending';

alter table public.contact_linkedin_suggestions enable row level security;
drop policy if exists contact_linkedin_suggestions_owner on public.contact_linkedin_suggestions;
create policy contact_linkedin_suggestions_owner on public.contact_linkedin_suggestions for all to authenticated
  using (is_owner()) with check (is_owner());
