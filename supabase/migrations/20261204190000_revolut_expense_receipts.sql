-- ============================================================================
-- Receipts and expense details from Revolut's Expenses API.
--
-- Revolut keeps an "expense" beside each card payment: the receipt photographed
-- in the Revolut app, the category and the tax rate chosen there. The sync
-- copies those onto the matching bank_transactions row and stores the receipt
-- file in the private `receipts` bucket, so a payment arrives in the bank feed
-- with its receipt already attached.
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table public.bank_transactions
  add column if not exists revolut_expense_id    text,
  add column if not exists revolut_expense_state text,
  add column if not exists revolut_category      text,
  add column if not exists tax_rate_percent      numeric(5,2),
  add column if not exists receipt_ids           text[] not null default '{}',
  add column if not exists receipt_path          text,
  add column if not exists receipt_synced_at     timestamptz;

create index if not exists idx_bank_transactions_external_id
  on public.bank_transactions(external_id);

alter table public.bank_connections
  add column if not exists last_receipts_note text;
