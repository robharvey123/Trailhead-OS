-- ============================================================================
-- Receipt inbox.
--
-- A receipt arrives as a phone photo or upload on /expenses/receipts, or by
-- email to the owner's +receipts address (or any Gmail message labelled
-- "Receipts"). Claude reads the supplier, date, total and VAT, then the matcher
-- looks for the bank line it paid. A confident match attaches the file to the
-- bank line (bank_transactions.receipt_path) and fills in the VAT rate and the
-- suggested Books account where the line has none. Everything else waits in
-- the review inbox.
--
-- Owner/admin only, like the bank feed. Files live in the private `receipts`
-- bucket under inbox/. The email poller keeps its cursor and last error in
-- bank_connections under provider 'receipts_email'. Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.receipts (
  id                    uuid primary key default gen_random_uuid(),
  source                text not null default 'upload' check (source in ('upload', 'email')),
  -- gmail:<message id>:<part>. Stops one email being read twice.
  source_ref            text,
  uploaded_by           uuid references auth.users(id) on delete set null,
  file_path             text not null,
  file_name             text,
  mime_type             text,
  size_bytes            integer,
  email_from            text,
  email_subject         text,
  email_received_at     timestamptz,

  status                text not null default 'processing'
                          check (status in ('processing', 'unmatched', 'suggested', 'matched', 'dismissed', 'failed')),

  -- What Claude read off the receipt. Editable on the review page.
  supplier              text,
  receipt_date          date,
  total                 numeric(14,2),
  currency              text,
  vat_amount            numeric(14,2),
  vat_rate_percent      numeric(5,2),
  account_code          text,
  description           text,
  extraction_confidence text check (extraction_confidence is null or extraction_confidence in ('high', 'medium', 'low')),
  extraction_raw        jsonb,
  extraction_error      text,
  extracted_at          timestamptz,

  -- The bank line it paid.
  bank_transaction_id   uuid references public.bank_transactions(id) on delete set null,
  expense_id            uuid references public.expenses(id) on delete set null,
  match_score           numeric(5,1),
  match_reason          text,
  matched_by            text check (matched_by is null or matched_by in ('auto', 'manual')),
  matched_at            timestamptz,
  suggested_transaction_ids uuid[] not null default '{}',
  -- Lines a person unmatched it from: never auto-attached to again.
  rejected_transaction_ids  uuid[] not null default '{}',
  last_matched_at       timestamptz,

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create unique index if not exists idx_receipts_source_ref on public.receipts(source_ref) where source_ref is not null;
-- One receipt per bank line.
create unique index if not exists idx_receipts_bank_transaction on public.receipts(bank_transaction_id) where bank_transaction_id is not null;
create index if not exists idx_receipts_status on public.receipts(status, created_at desc);

alter table public.receipts enable row level security;

drop policy if exists receipts_admin_rw on public.receipts;
create policy receipts_admin_rw on public.receipts
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists receipts_updated_at on public.receipts;
create trigger receipts_updated_at before update on public.receipts
  for each row execute function update_workspace_updated_at();
