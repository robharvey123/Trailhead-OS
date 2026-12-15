-- ============================================================================
-- Product enquiry intake: Engineer OS, MVP Cricket and MVP Golf in one inbox.
--
-- Each product site posts its form submissions (contact, demo, early access,
-- callback...) server to server to /api/webhooks/product-enquiry, signed with
-- that product's secret. Every submission is kept in product_enquiries. The
-- person then shows up in Leads (lead_candidates, one row per email) tagged
-- with the product, or, if they are already a contact, the enquiry is logged
-- on their record. Either way the team gets a bell notice and a push.
--
-- Also:
--   * lead_candidates gets phone, enquiry kind/fields, an owner (assigned_to)
--     and the follow-up task made on approve,
--   * team_products gets lead_owner_id: who new leads for that product go to
--     by default (set it on the Leads page, e.g. Engineer OS -> Fran).
--
-- Safe to run twice.
-- ============================================================================

-- 1. New lead source -------------------------------------------------------
alter table public.lead_candidates drop constraint if exists lead_candidates_source_check;
alter table public.lead_candidates add constraint lead_candidates_source_check
  check (source in ('enquiry', 'form_email', 'email', 'engineer_os', 'manual', 'product_form'));

-- 2. Hand-off fields on a lead --------------------------------------------
alter table public.lead_candidates add column if not exists phone text;
alter table public.lead_candidates add column if not exists enquiry_kind text;
alter table public.lead_candidates add column if not exists enquiry_fields jsonb;
alter table public.lead_candidates add column if not exists assigned_to uuid references auth.users(id) on delete set null;
alter table public.lead_candidates add column if not exists assigned_at timestamptz;
alter table public.lead_candidates add column if not exists follow_up_task_id uuid references public.engagement_tasks(id) on delete set null;
create index if not exists lead_candidates_assigned_idx on public.lead_candidates (assigned_to) where status = 'pending';
create index if not exists lead_candidates_product_idx on public.lead_candidates (product_slug, last_seen_at desc) where status = 'pending';
comment on column public.lead_candidates.assigned_to is 'Who is handling this lead. Defaults to team_products.lead_owner_id for the product.';
comment on column public.lead_candidates.follow_up_task_id is 'The "call them" task created for the owner when the lead was approved.';

-- 3. Default owner per product ---------------------------------------------
alter table public.team_products add column if not exists lead_owner_id uuid references auth.users(id) on delete set null;
comment on column public.team_products.lead_owner_id is 'New leads for this product are assigned to this user (and they get the push).';

-- 4. Every product enquiry, as received ------------------------------------
create table if not exists public.product_enquiries (
  id uuid primary key default gen_random_uuid(),
  product_slug text not null references public.team_products(slug) on delete cascade,
  external_id text not null check (length(external_id) between 1 and 120),
  kind text not null default 'contact',
  name text,
  email text check (email is null or email = lower(btrim(email))),
  phone text,
  organisation text,
  role text,
  message text,
  fields jsonb not null default '{}'::jsonb,
  page_url text,
  consent_text text,
  attribution jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  outcome text not null default 'new_lead' check (outcome in ('new_lead', 'repeat_lead', 'existing_contact', 'ignored')),
  lead_candidate_id uuid references public.lead_candidates(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  unique (product_slug, external_id)
);
create index if not exists product_enquiries_received_idx on public.product_enquiries (product_slug, received_at desc);
create index if not exists product_enquiries_email_idx on public.product_enquiries (email, received_at desc) where email is not null;
create index if not exists product_enquiries_lead_idx on public.product_enquiries (lead_candidate_id) where lead_candidate_id is not null;
create index if not exists product_enquiries_contact_idx on public.product_enquiries (contact_id) where contact_id is not null;
comment on table public.product_enquiries is
  'Every enquiry posted by engineeros.uk, mvpcricket.app and mvpgolf.app to /api/webhooks/product-enquiry. Idempotent on (product_slug, external_id).';

alter table public.product_enquiries enable row level security;
revoke all on public.product_enquiries from anon;
grant select on public.product_enquiries to authenticated;
grant all on public.product_enquiries to service_role;

drop policy if exists product_enquiries_admin_select on public.product_enquiries;
create policy product_enquiries_admin_select on public.product_enquiries for select to authenticated
  using (public.is_admin());
drop policy if exists product_enquiries_seat_select on public.product_enquiries;
create policy product_enquiries_seat_select on public.product_enquiries for select to authenticated
  using (public.is_seat() and public.lead_in_seat_scope(product_slug));
