-- ============================================================================
-- Invoice revisions: change a sent invoice that has no payments, keeping its
-- number and client link. Each revision keeps a copy of the version before it.
--
-- invoices.revision        1 for the original, 2 after the first revision...
-- invoice_revisions        one row per superseded version (full row as jsonb)
-- invoice_events 'revised' activity trail entry
--
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table public.invoices add column if not exists revision integer not null default 1;

create table if not exists public.invoice_revisions (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.invoices(id) on delete cascade,
  revision    integer not null,
  total       numeric(12,2),
  snapshot    jsonb not null,
  reason      text,
  created_at  timestamptz not null default now(),
  unique (invoice_id, revision)
);

create index if not exists idx_invoice_revisions_invoice on public.invoice_revisions(invoice_id, revision desc);

alter table public.invoice_revisions enable row level security;
drop policy if exists invoice_revisions_admin_all on public.invoice_revisions;
create policy invoice_revisions_admin_all on public.invoice_revisions
  for all to authenticated using (is_admin()) with check (is_admin());

alter table public.invoice_events drop constraint if exists invoice_events_type_check;
alter table public.invoice_events add constraint invoice_events_type_check
  check (type in ('published', 'sent', 'viewed', 'reminder', 'card_checkout', 'paypal_checkout', 'revoked', 'paid', 'revised'));
