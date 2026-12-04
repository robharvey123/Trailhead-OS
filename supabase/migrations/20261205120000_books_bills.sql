-- ============================================================================
-- Books, supplier bills: what the company owes before it pays.
--
-- bills                      one row per supplier bill. Posted on its date:
--                            Dr the cost account (net, plus VAT when registered),
--                            Cr 2100 Trade creditors.
-- bank_transactions.bill_id  a bank payment that settles a bill. The line is
--                            explained to 2100, so it posts Dr 2100, Cr bank.
-- bills.paid_personally_on   a bill a director paid personally: Dr 2100,
--                            Cr their loan account.
--
-- Run after the ledger migration. Owner/admin only. Idempotent.
-- ============================================================================

create table if not exists public.bills (
  id                   uuid primary key default gen_random_uuid(),
  supplier             text not null,
  reference            text,
  description          text,
  issue_date           date not null,
  due_date             date not null,
  currency             text not null default 'GBP',
  fx_rate_to_gbp       numeric(14,6) not null default 1 check (fx_rate_to_gbp > 0),
  net                  numeric(14,2) not null check (net >= 0),
  vat                  numeric(14,2) not null default 0 check (vat >= 0),
  total                numeric(14,2) generated always as (net + vat) stored,
  ledger_account_code  text not null references public.ledger_accounts(code) on update cascade,
  paid_personally_on   date,
  paid_personally_code text references public.ledger_accounts(code) on update cascade,
  void                 boolean not null default false,
  receipt_path         text,
  created_by           uuid references auth.users(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (due_date >= issue_date)
);

create index if not exists idx_bills_due on public.bills(due_date) where not void;

alter table public.bills enable row level security;
drop policy if exists bills_admin_rw on public.bills;
create policy bills_admin_rw on public.bills
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists bills_updated_at on public.bills;
create trigger bills_updated_at before update on public.bills
  for each row execute function update_workspace_updated_at();

alter table public.bank_transactions
  add column if not exists bill_id uuid references public.bills(id) on delete set null;
create index if not exists idx_bank_transactions_bill on public.bank_transactions(bill_id) where bill_id is not null;

notify pgrst, 'reload schema';
