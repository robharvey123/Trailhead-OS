-- ============================================================================
-- Supplier payments queued as Revolut payment drafts.
--
-- One row per payment sent to Revolut as a draft. A draft moves no money:
-- it waits in the Revolut app until the owner approves it there. `status`
-- follows the draft: awaiting_approval, processing, paid, failed, cancelled.
-- Payee bank details are not stored here; Revolut holds them as counterparties.
--
-- Owner/admin only (is_admin()), same as the rest of the bank data.
-- Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.supplier_payments (
  id                       uuid primary key default gen_random_uuid(),
  provider                 text not null default 'revolut',
  payee_name               text not null,
  counterparty_id          text not null,
  counterparty_account_id  text,
  source_account_id        text not null,
  amount                   numeric(14,2) not null check (amount > 0),
  currency                 text not null default 'GBP',
  reference                text not null,
  note                     text,
  scheduled_for            date,
  draft_id                 text not null unique,
  draft_payment_id         text,
  status                   text not null default 'awaiting_approval'
                             check (status in ('awaiting_approval','processing','paid','failed','cancelled')),
  status_detail            text,
  status_checked_at        timestamptz,
  created_by               uuid references auth.users(id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index if not exists idx_supplier_payments_status
  on public.supplier_payments(status, created_at desc);

drop trigger if exists supplier_payments_updated_at on public.supplier_payments;
create trigger supplier_payments_updated_at before update on public.supplier_payments
  for each row execute function update_workspace_updated_at();

alter table public.supplier_payments enable row level security;

drop policy if exists supplier_payments_admin_rw on public.supplier_payments;
create policy supplier_payments_admin_rw on public.supplier_payments
  for all to authenticated using (is_admin()) with check (is_admin());
