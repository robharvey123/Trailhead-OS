-- ============================================================================
-- PayPal: invoice checkout and the PayPal account as a bank in Books.
--
-- paypal_orders                one row per PayPal checkout started from the
--                              client invoice page. Service role only.
-- invoice_payments             gains method 'paypal' and paypal_capture_id,
--                              unique, so a capture is recorded once whatever
--                              mix of return page, webhook and sync sees it.
-- bank_connections             gains checkout_enabled: the Settings switch for
--                              offering PayPal on invoices (row provider 'paypal').
-- invoice_events               gains type 'paypal_checkout'.
--
-- PayPal transactions go into bank_accounts / bank_transactions with
-- provider 'paypal'. No new columns there: the ledger trigger gives each
-- PayPal currency balance its own 12xx bank account automatically.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.paypal_orders (
  id                  uuid primary key default gen_random_uuid(),
  invoice_id          uuid not null references public.invoices(id) on delete cascade,
  order_id            text not null unique,
  amount              numeric(14,2) not null check (amount > 0),
  currency            text not null,
  status              text not null default 'CREATED',
  approve_url         text,
  capture_id          text unique,
  payer_email         text,
  paid_at             timestamptz,
  invoice_payment_id  uuid references public.invoice_payments(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_paypal_orders_invoice on public.paypal_orders(invoice_id, created_at desc);

alter table public.paypal_orders enable row level security;
drop policy if exists paypal_orders_admin_read on public.paypal_orders;
create policy paypal_orders_admin_read on public.paypal_orders
  for select to authenticated using (is_admin());

drop trigger if exists paypal_orders_updated_at on public.paypal_orders;
create trigger paypal_orders_updated_at before update on public.paypal_orders
  for each row execute function update_workspace_updated_at();

-- Invoice payments.
alter table public.invoice_payments drop constraint if exists invoice_payments_method_check;
alter table public.invoice_payments add constraint invoice_payments_method_check
  check (method in ('bank_transfer','stripe','card','cash','cheque','other','direct_debit','paypal'));

alter table public.invoice_payments add column if not exists paypal_capture_id text;
create unique index if not exists idx_invoice_payments_paypal_capture
  on public.invoice_payments(paypal_capture_id) where paypal_capture_id is not null;

-- Settings switch. Off until turned on in Settings, Invoicing.
alter table public.bank_connections add column if not exists checkout_enabled boolean not null default false;
insert into public.bank_connections (provider, checkout_enabled) values ('paypal', false)
  on conflict (provider) do nothing;

-- Activity trail.
alter table public.invoice_events drop constraint if exists invoice_events_type_check;
alter table public.invoice_events add constraint invoice_events_type_check
  check (type in ('published', 'sent', 'viewed', 'reminder', 'card_checkout', 'paypal_checkout', 'revoked', 'paid'));
