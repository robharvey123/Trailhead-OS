-- ============================================================================
-- Stripe: card checkout on client invoices and the Stripe balance in Books.
--
-- stripe_checkouts             one row per Stripe Checkout session started
--                              from the client invoice page. Service role only.
-- invoice_payments             already has method 'stripe' and a unique
--                              stripe_payment_intent_id, so a payment is
--                              recorded once whatever mix of return page,
--                              webhook and sync sees it.
-- bank_connections             row 'stripe': checkout_enabled is the switch
--                              that shows Stripe card checkout to clients once
--                              live keys are in. Off by default.
--
-- Stripe balance transactions go into bank_accounts / bank_transactions with
-- provider 'stripe'. No new columns there: the ledger trigger gives the
-- Stripe balance its own 12xx bank account automatically.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.stripe_checkouts (
  id                  uuid primary key default gen_random_uuid(),
  invoice_id          uuid not null references public.invoices(id) on delete cascade,
  session_id          text not null unique,
  amount              numeric(14,2) not null check (amount > 0),
  currency            text not null,
  status              text not null default 'open',
  checkout_url        text,
  live                boolean not null default false,
  payment_intent_id   text unique,
  customer_email      text,
  paid_at             timestamptz,
  expires_at          timestamptz,
  invoice_payment_id  uuid references public.invoice_payments(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_stripe_checkouts_invoice on public.stripe_checkouts(invoice_id, created_at desc);
create index if not exists idx_stripe_checkouts_open on public.stripe_checkouts(status, created_at desc);

alter table public.stripe_checkouts enable row level security;
drop policy if exists stripe_checkouts_admin_read on public.stripe_checkouts;
create policy stripe_checkouts_admin_read on public.stripe_checkouts
  for select to authenticated using (is_admin());

drop trigger if exists stripe_checkouts_updated_at on public.stripe_checkouts;
create trigger stripe_checkouts_updated_at before update on public.stripe_checkouts
  for each row execute function update_workspace_updated_at();

-- Make sure the unique index on stripe_payment_intent_id is there (older
-- databases may only have the column).
alter table public.invoice_payments add column if not exists stripe_payment_intent_id text;
create unique index if not exists idx_invoice_payments_stripe_pi
  on public.invoice_payments(stripe_payment_intent_id) where stripe_payment_intent_id is not null;

-- Switch for clients. Off until turned on in Settings, Invoicing.
alter table public.bank_connections add column if not exists checkout_enabled boolean not null default false;
insert into public.bank_connections (provider, checkout_enabled) values ('stripe', false)
  on conflict (provider) do nothing;

-- Activity trail.
alter table public.invoice_events drop constraint if exists invoice_events_type_check;
alter table public.invoice_events add constraint invoice_events_type_check
  check (type in ('published', 'sent', 'viewed', 'reminder', 'card_checkout', 'paypal_checkout', 'stripe_checkout', 'revoked', 'paid', 'revised'));
