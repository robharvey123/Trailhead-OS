-- ============================================================================
-- Pay-by-card links (Revolut Merchant API) for invoices and quotes.
--
-- One row per Revolut order. The webhook (or "Check status") moves `state`
-- to completed; for an invoice that also records a payment in the ledger.
-- invoice_payments.card_payment_link_id is unique, so a replayed webhook
-- records exactly one payment.
-- Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.card_payment_links (
  id            uuid primary key default gen_random_uuid(),
  provider      text not null default 'revolut',
  entity_type   text not null check (entity_type in ('invoice','quote')),
  entity_id     uuid not null,
  order_id      text not null unique,
  checkout_url  text not null,
  amount        numeric(12,2) not null check (amount > 0),
  currency      text not null default 'GBP',
  description   text,
  state         text not null default 'pending',
  paid_at       timestamptz,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_card_payment_links_entity
  on public.card_payment_links(entity_type, entity_id, created_at desc);

drop trigger if exists card_payment_links_updated_at on public.card_payment_links;
create trigger card_payment_links_updated_at before update on public.card_payment_links
  for each row execute function update_workspace_updated_at();

alter table public.card_payment_links enable row level security;

-- Same pair invoices and quotes carry: employees read and write, the sales seat is denied.
drop policy if exists card_payment_links_employee_rw on public.card_payment_links;
create policy card_payment_links_employee_rw on public.card_payment_links
  for all to authenticated using (is_employee()) with check (is_employee());

drop policy if exists card_payment_links_deny_sales on public.card_payment_links;
create policy card_payment_links_deny_sales on public.card_payment_links
  as restrictive for all to authenticated
  using (not public.is_sales()) with check (not public.is_sales());

alter table public.invoice_payments
  add column if not exists card_payment_link_id uuid references public.card_payment_links(id) on delete set null;
create unique index if not exists idx_invoice_payments_card_payment_link
  on public.invoice_payments(card_payment_link_id) where card_payment_link_id is not null;
