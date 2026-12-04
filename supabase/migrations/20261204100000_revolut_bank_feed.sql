-- ============================================================================
-- Revolut Business bank feed.
--
-- bank_accounts      one row per Revolut account (GBP, EUR, ...) with its last
--                    known balance. Refreshed on every sync.
-- bank_transactions  one row per transaction leg. Money in is matched to open
--                    invoices; money out waits in the feed until it is turned
--                    into an expense or dismissed.
-- bank_connections   one row per provider: webhook id, encrypted webhook
--                    signing secret, last sync result. Service role only.
--
-- Bank data is owner/admin only (is_admin()), never the sales seat.
-- Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.bank_accounts (
  id            uuid primary key default gen_random_uuid(),
  provider      text not null default 'revolut',
  external_id   text not null,
  name          text,
  currency      text not null,
  balance       numeric(14,2) not null default 0,
  state         text,
  is_public     boolean,
  synced_at     timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (provider, external_id)
);

create table if not exists public.bank_transactions (
  id                     uuid primary key default gen_random_uuid(),
  provider               text not null default 'revolut',
  external_id            text not null,
  leg_id                 text not null,
  account_external_id    text,
  type                   text,
  state                  text,
  direction              text not null check (direction in ('in','out')),
  amount                 numeric(14,2) not null check (amount >= 0),
  fee                    numeric(14,2) not null default 0,
  currency               text not null,
  bill_amount            numeric(14,2),
  bill_currency          text,
  description            text,
  reference              text,
  merchant_name          text,
  merchant_category_code text,
  counterparty_type      text,
  internal               boolean not null default false,
  occurred_at            timestamptz not null,
  completed_at           timestamptz,
  raw                    jsonb,
  suggested_category     text,
  -- Review state. The sync never writes these columns, so a re-sync cannot
  -- undo a decision.
  review_status          text not null default 'new'
                           check (review_status in ('new','matched','expensed','ignored')),
  suggested_invoice_id   uuid references public.invoices(id) on delete set null,
  invoice_id             uuid references public.invoices(id) on delete set null,
  expense_id             uuid references public.expenses(id) on delete set null,
  review_note            text,
  reviewed_at            timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (provider, external_id, leg_id)
);

create index if not exists idx_bank_transactions_occurred_at on public.bank_transactions(occurred_at desc);
create index if not exists idx_bank_transactions_review on public.bank_transactions(review_status, direction);
create index if not exists idx_bank_transactions_invoice_id on public.bank_transactions(invoice_id);

create table if not exists public.bank_connections (
  provider                 text primary key,
  webhook_id               text,
  webhook_url              text,
  webhook_secret_encrypted text,
  last_synced_at           timestamptz,
  last_sync_error          text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

alter table public.bank_accounts enable row level security;
alter table public.bank_transactions enable row level security;
alter table public.bank_connections enable row level security;
-- bank_connections: intentionally no policies, service role only.

drop policy if exists bank_accounts_admin_rw on public.bank_accounts;
create policy bank_accounts_admin_rw on public.bank_accounts
  for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists bank_transactions_admin_rw on public.bank_transactions;
create policy bank_transactions_admin_rw on public.bank_transactions
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists bank_accounts_updated_at on public.bank_accounts;
create trigger bank_accounts_updated_at before update on public.bank_accounts
  for each row execute function update_workspace_updated_at();

drop trigger if exists bank_transactions_updated_at on public.bank_transactions;
create trigger bank_transactions_updated_at before update on public.bank_transactions
  for each row execute function update_workspace_updated_at();

drop trigger if exists bank_connections_updated_at on public.bank_connections;
create trigger bank_connections_updated_at before update on public.bank_connections
  for each row execute function update_workspace_updated_at();

-- A bank transaction settles at most one ledger payment and becomes at most
-- one expense. The unique indexes make webhook replays and double clicks safe.
alter table public.invoice_payments
  add column if not exists bank_transaction_id uuid references public.bank_transactions(id) on delete set null;
create unique index if not exists idx_invoice_payments_bank_transaction
  on public.invoice_payments(bank_transaction_id) where bank_transaction_id is not null;

alter table public.expenses
  add column if not exists bank_transaction_id uuid references public.bank_transactions(id) on delete set null;
create unique index if not exists idx_expenses_bank_transaction
  on public.expenses(bank_transaction_id) where bank_transaction_id is not null;

alter table public.expenses drop constraint if exists expenses_source_check;
alter table public.expenses add constraint expenses_source_check
  check (source in ('os','cowork','import','bank'));
