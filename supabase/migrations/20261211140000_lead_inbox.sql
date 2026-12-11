-- ============================================================================
-- Lead inbox: inbound enquiries and emails, enriched, waiting for approval.
--
-- Every few minutes /api/cron/leads looks at:
--   * new enquiries (Trailhead contact form and discovery form),
--   * form notification emails from mvpcricket.app, mvpgolf.app and
--     engineeros.uk (the enquirer's details are parsed out of the body),
--   * inbound emails from people who are not in the CRM yet (newsletters,
--     automated senders, vendors and existing contacts are skipped),
--   * Engineer OS webhook leads (the contact already exists; it gets
--     enriched and linked to an account).
-- Each sender becomes one lead_candidates row (one per email address, ever).
-- Enrichment fills in role, company, LinkedIn URL and company size from People
-- Data Labs (PDL_API_KEY) and, failing that, a Claude web search for the
-- public LinkedIn profile URL. Nothing touches contacts or accounts until
-- someone approves the row in Leads; dismissing it keeps the address so the
-- sender is never suggested again.
--
-- Also adds linkedin_url to contacts and accounts.
-- Safe to run twice.
-- ============================================================================

alter table public.contacts add column if not exists linkedin_url text;
alter table public.accounts add column if not exists linkedin_url text;
comment on column public.contacts.linkedin_url is 'Public LinkedIn profile URL (https://www.linkedin.com/in/...).';
comment on column public.accounts.linkedin_url is 'Public LinkedIn company page URL.';

create table if not exists public.lead_candidates (
  id uuid primary key default gen_random_uuid(),
  -- Where we first saw them.
  source text not null check (source in ('enquiry', 'form_email', 'email', 'engineer_os', 'manual')),
  email text not null check (email = lower(btrim(email)) and email like '%@%'),
  -- What the sender told us.
  source_name text,
  source_company text,
  source_role text,
  subject text,
  snippet text,
  product_slug text references public.team_products(slug) on delete set null,
  workstream_slug text,
  enquiry_id uuid references public.enquiries(id) on delete set null,
  email_log_id uuid references public.email_logs(id) on delete set null,
  inbound_lead_id uuid references public.inbound_leads(id) on delete set null,
  message_count int not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- What enrichment proposes. Editable before approval.
  name text,
  job_title text,
  linkedin_url text,
  company_name text,
  company_domain text,
  company_website text,
  company_size text,
  company_industry text,
  company_linkedin_url text,
  location text,
  is_free_mail boolean not null default false,
  confidence text check (confidence in ('high', 'medium', 'low')),
  enrich_status text not null default 'pending' check (enrich_status in ('pending', 'done', 'no_match', 'failed', 'skipped')),
  enrich_provider text,
  enrich_attempts int not null default 0,
  enrich_error text,
  enriched_at timestamptz,
  enrichment jsonb,
  -- CRM records it already matches (Engineer OS leads, a new person at a known domain).
  existing_contact_id uuid references public.contacts(id) on delete set null,
  existing_account_id uuid references public.accounts(id) on delete set null,
  -- Decision.
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  contact_id uuid references public.contacts(id) on delete set null,
  account_id uuid references public.accounts(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  dismiss_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists lead_candidates_email_key on public.lead_candidates (email);
create index if not exists lead_candidates_pending_idx on public.lead_candidates (status, last_seen_at desc);
create index if not exists lead_candidates_enrich_idx on public.lead_candidates (enrich_status) where status = 'pending';
create index if not exists lead_candidates_enriched_at_idx on public.lead_candidates (enriched_at) where enrich_provider is not null;

comment on table public.lead_candidates is
  'Inbound people waiting to be added to the CRM: one row per email address. Filled by /api/cron/leads, approved or dismissed in Leads.';

-- Domains or addresses never to suggest ("ignore everyone at this domain").
create table if not exists public.lead_ignore (
  pattern text primary key check (pattern = lower(btrim(pattern)) and length(pattern) > 2),
  reason text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.lead_ignore is
  'Senders the lead scan skips. An entry with @ is one address; without @ it is a whole domain (and its subdomains).';

-- Scan cursors so each run only reads what is new.
create table if not exists public.lead_scan_state (
  id int primary key default 1 check (id = 1),
  emails_scanned_to timestamptz,
  enquiries_scanned_to timestamptz,
  inbound_scanned_to timestamptz,
  last_run_at timestamptz,
  last_result jsonb
);
insert into public.lead_scan_state (id) values (1) on conflict (id) do nothing;

create or replace function public.lead_candidates_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end
$$;
drop trigger if exists lead_candidates_touch on public.lead_candidates;
create trigger lead_candidates_touch before update on public.lead_candidates
  for each row execute function public.lead_candidates_touch();

-- ---------------------------------------------------------------------------
-- RLS. Owner and admin see everything. A seat (Fran, Freddie) with the
-- Enquiries switch on sees leads for its own products and can edit and
-- decide them. The approve itself runs server side with the service role
-- after the page has checked the row is visible to the caller.
-- ---------------------------------------------------------------------------
alter table public.lead_candidates enable row level security;
alter table public.lead_ignore enable row level security;
alter table public.lead_scan_state enable row level security;
revoke all on public.lead_candidates, public.lead_ignore, public.lead_scan_state from anon;
grant select, update on public.lead_candidates to authenticated;
grant select, insert, delete on public.lead_ignore to authenticated;
grant select on public.lead_scan_state to authenticated;
grant all on public.lead_candidates, public.lead_ignore, public.lead_scan_state to service_role;

create or replace function public.lead_in_seat_scope(p_product text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_product is not null
    and public.seat_can(array['enquiries'], 'edit')
    and exists (select 1 from public.user_products up where up.user_id = auth.uid() and up.product_slug = p_product)
$$;
revoke all on function public.lead_in_seat_scope(text) from public, anon;
grant execute on function public.lead_in_seat_scope(text) to authenticated, service_role;

drop policy if exists lead_candidates_admin_all on public.lead_candidates;
create policy lead_candidates_admin_all on public.lead_candidates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists lead_candidates_seat_select on public.lead_candidates;
create policy lead_candidates_seat_select on public.lead_candidates for select to authenticated
  using (public.is_seat() and public.lead_in_seat_scope(product_slug));
drop policy if exists lead_candidates_seat_update on public.lead_candidates;
create policy lead_candidates_seat_update on public.lead_candidates for update to authenticated
  using (public.is_seat() and public.lead_in_seat_scope(product_slug))
  with check (public.is_seat() and public.lead_in_seat_scope(product_slug));

drop policy if exists lead_ignore_admin_all on public.lead_ignore;
create policy lead_ignore_admin_all on public.lead_ignore for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists lead_ignore_seat_insert on public.lead_ignore;
create policy lead_ignore_seat_insert on public.lead_ignore for insert to authenticated
  with check (public.is_seat() and public.seat_can(array['enquiries'], 'edit'));

drop policy if exists lead_scan_state_admin_select on public.lead_scan_state;
create policy lead_scan_state_admin_select on public.lead_scan_state for select to authenticated
  using (public.is_admin());
