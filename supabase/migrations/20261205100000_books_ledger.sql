-- ============================================================================
-- Books ledger: chart of accounts, journals, bank lines coded to any account,
-- and the company's financial year end.
--
-- The ledger is double entry but mostly derived: invoices, payments, expenses
-- and bank lines are turned into postings when the books are read, so they can
-- never drift from the records they come from. Only manual journals (opening
-- balances, adjustments) are stored as postings.
--
-- ledger_accounts   the chart of accounts. One row per nominal code. Bank
--                   accounts get one each (1200 upwards), added by trigger.
-- journals          manual journals and the opening balances journal.
-- journal_lines     their debit and credit lines, by nominal code.
-- bank_transactions ledger_account_code: a bank line explained straight to an
--                   account (director's loan, transfer, tax, share capital).
--                   review_status gains 'explained'.
--                   amount_gbp: the pound value of a line in another currency,
--                   when it cannot be worked out.
-- expenses          ledger_account_code: overrides the account its category
--                   maps to.
-- os_company_settings year_end_month, year_end_day, books_start_date.
--
-- Owner/admin only (is_admin()), like the rest of the bank data.
-- Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.ledger_accounts (
  code            text primary key check (code ~ '^[0-9]{4}$'),
  name            text not null,
  -- asset, liability, equity, income, expense
  type            text not null check (type in ('asset','liability','equity','income','expense')),
  -- Finer grouping for the balance sheet and profit and loss.
  subtype         text not null,
  bank_account_id uuid unique references public.bank_accounts(id) on delete set null,
  system          boolean not null default false,
  archived        boolean not null default false,
  sort_order      int not null default 0,
  created_at      timestamptz not null default now()
);

alter table public.ledger_accounts enable row level security;
drop policy if exists ledger_accounts_admin_rw on public.ledger_accounts;
create policy ledger_accounts_admin_rw on public.ledger_accounts
  for all to authenticated using (is_admin()) with check (is_admin());

-- The standard chart. System accounts are used by the automatic postings and
-- cannot be archived.
insert into public.ledger_accounts (code, name, type, subtype, system, sort_order) values
  ('0030', 'Computer equipment',                 'asset',     'fixed_asset',      false, 30),
  ('0031', 'Computer equipment depreciation',    'asset',     'fixed_asset',      false, 31),
  ('0040', 'Office equipment',                   'asset',     'fixed_asset',      false, 40),
  ('0041', 'Office equipment depreciation',      'asset',     'fixed_asset',      false, 41),
  ('1100', 'Trade debtors',                      'asset',     'current_asset',    true, 1100),
  ('1150', 'Prepayments',                        'asset',     'current_asset',    false, 1150),
  ('1160', 'Other debtors',                      'asset',     'current_asset',    false, 1160),
  ('1250', 'Payments not in the bank feed',      'asset',     'current_asset',    true, 1250),
  ('1290', 'Transfers between own accounts',     'asset',     'bank',             true, 1290),
  ('1299', 'Bank account not set up',            'asset',     'bank',             true, 1299),
  ('2100', 'Trade creditors',                    'liability', 'current_liability', false, 2100),
  ('2200', 'VAT',                                'liability', 'current_liability', true, 2200),
  ('2210', 'PAYE and NI',                        'liability', 'current_liability', false, 2210),
  ('2220', 'Corporation tax',                    'liability', 'current_liability', false, 2220),
  ('2300', 'Accruals',                           'liability', 'current_liability', false, 2300),
  ('2310', 'Deferred income',                    'liability', 'current_liability', false, 2310),
  ('2400', 'Dividends payable',                  'liability', 'current_liability', false, 2400),
  ('2500', 'Director''s loan account',           'liability', 'director',         true, 2500),
  ('3000', 'Share capital',                      'equity',    'share_capital',    false, 3000),
  ('3100', 'Retained earnings',                  'equity',    'retained_earnings', true, 3100),
  ('3200', 'Dividends',                          'equity',    'dividends',        false, 3200),
  ('4000', 'Sales',                              'income',    'sales',            true, 4000),
  ('4900', 'Other income',                       'income',    'other_income',     false, 4900),
  ('4910', 'Bank interest received',             'income',    'other_income',     false, 4910),
  ('5000', 'Cost of sales',                      'expense',   'cost_of_sales',    false, 5000),
  ('5100', 'Subcontractors',                     'expense',   'cost_of_sales',    false, 5100),
  ('6000', 'Travel',                             'expense',   'overhead',         true, 6000),
  ('6010', 'Subsistence and meals',              'expense',   'overhead',         true, 6010),
  ('6020', 'Mileage',                            'expense',   'overhead',         false, 6020),
  ('6100', 'Software',                           'expense',   'overhead',         true, 6100),
  ('6110', 'Subscriptions',                      'expense',   'overhead',         true, 6110),
  ('6200', 'Equipment under £1,000',             'expense',   'overhead',         true, 6200),
  ('6300', 'Accountancy fees',                   'expense',   'overhead',         false, 6300),
  ('6310', 'Legal and professional fees',        'expense',   'overhead',         false, 6310),
  ('6400', 'Advertising and marketing',          'expense',   'overhead',         false, 6400),
  ('6500', 'Telephone and internet',             'expense',   'overhead',         false, 6500),
  ('6600', 'Office costs and stationery',        'expense',   'overhead',         false, 6600),
  ('6610', 'Use of home as office',              'expense',   'overhead',         false, 6610),
  ('6700', 'Insurance',                          'expense',   'overhead',         false, 6700),
  ('6800', 'Bank charges',                       'expense',   'overhead',         true, 6800),
  ('6810', 'Card and payment processing fees',   'expense',   'overhead',         false, 6810),
  ('6900', 'Other expenses',                     'expense',   'overhead',         true, 6900),
  ('6910', 'Entertaining (not allowable)',       'expense',   'overhead',         false, 6910),
  ('6950', 'Currency gains and losses',          'expense',   'overhead',         true, 6950),
  ('7000', 'Directors'' salaries',               'expense',   'staff',            false, 7000),
  ('7010', 'Employer''s NI',                     'expense',   'staff',            false, 7010),
  ('7020', 'Staff salaries',                     'expense',   'staff',            false, 7020),
  ('7030', 'Pension contributions',              'expense',   'staff',            false, 7030),
  ('7100', 'Depreciation',                       'expense',   'overhead',         false, 7100),
  ('8000', 'Corporation tax',                    'expense',   'tax',              false, 8000),
  ('9999', 'Suspense',                           'asset',     'suspense',         true, 9999)
on conflict (code) do nothing;

-- One ledger account per bank account, numbered from 1200.
create or replace function public.ledger_add_bank_account() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  next_code int;
begin
  if exists (select 1 from public.ledger_accounts where bank_account_id = new.id) then
    return new;
  end if;
  select coalesce(max(code::int), 1199) + 1 into next_code
    from public.ledger_accounts where code between '1200' and '1249';
  if next_code > 1249 then
    return new;
  end if;
  insert into public.ledger_accounts (code, name, type, subtype, bank_account_id, system, sort_order)
  values (
    lpad(next_code::text, 4, '0'),
    trim(both ' ' from initcap(coalesce(new.provider, 'bank')) || ' ' || coalesce(nullif(new.name, ''), 'account') || ' ' || new.currency),
    'asset', 'bank', new.id, true, next_code
  )
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists bank_accounts_ledger on public.bank_accounts;
create trigger bank_accounts_ledger after insert on public.bank_accounts
  for each row execute function public.ledger_add_bank_account();

-- Bank accounts that already exist, oldest first.
do $$
declare
  r record;
  next_code int;
begin
  for r in select * from public.bank_accounts order by created_at, id loop
    if not exists (select 1 from public.ledger_accounts where bank_account_id = r.id) then
      select coalesce(max(code::int), 1199) + 1 into next_code
        from public.ledger_accounts where code between '1200' and '1249';
      exit when next_code > 1249;
      insert into public.ledger_accounts (code, name, type, subtype, bank_account_id, system, sort_order)
      values (
        lpad(next_code::text, 4, '0'),
        trim(both ' ' from initcap(coalesce(r.provider, 'bank')) || ' ' || coalesce(nullif(r.name, ''), 'account') || ' ' || r.currency),
        'asset', 'bank', r.id, true, next_code
      );
    end if;
  end loop;
end $$;

-- Manual journals.
create table if not exists public.journals (
  id          uuid primary key default gen_random_uuid(),
  date        date not null,
  kind        text not null default 'manual' check (kind in ('manual','opening')),
  reference   text,
  description text not null,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.journal_lines (
  id           uuid primary key default gen_random_uuid(),
  journal_id   uuid not null references public.journals(id) on delete cascade,
  account_code text not null references public.ledger_accounts(code) on update cascade,
  description  text,
  debit        numeric(14,2) not null default 0 check (debit >= 0),
  credit       numeric(14,2) not null default 0 check (credit >= 0),
  sort_order   int not null default 0,
  check (debit = 0 or credit = 0)
);

create index if not exists idx_journals_date on public.journals(date);
create index if not exists idx_journal_lines_journal on public.journal_lines(journal_id);
create index if not exists idx_journal_lines_account on public.journal_lines(account_code);

alter table public.journals enable row level security;
alter table public.journal_lines enable row level security;
drop policy if exists journals_admin_rw on public.journals;
create policy journals_admin_rw on public.journals
  for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists journal_lines_admin_rw on public.journal_lines;
create policy journal_lines_admin_rw on public.journal_lines
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists journals_updated_at on public.journals;
create trigger journals_updated_at before update on public.journals
  for each row execute function update_workspace_updated_at();

-- Bank lines explained straight to an account.
alter table public.bank_transactions
  add column if not exists ledger_account_code text references public.ledger_accounts(code) on update cascade,
  add column if not exists amount_gbp numeric(14,2) check (amount_gbp is null or amount_gbp >= 0);

alter table public.bank_transactions drop constraint if exists bank_transactions_review_status_check;
alter table public.bank_transactions add constraint bank_transactions_review_status_check
  check (review_status in ('new','matched','expensed','ignored','explained'));

-- An expense can be coded to a specific account instead of its category's.
alter table public.expenses
  add column if not exists ledger_account_code text references public.ledger_accounts(code) on update cascade;

-- Saved bank rules can explain lines to an account too (only if the bank
-- rules table has been created).
do $$
begin
  if to_regclass('public.bank_rules') is not null then
    alter table public.bank_rules add column if not exists ledger_account_code text references public.ledger_accounts(code) on update cascade;
    alter table public.bank_rules drop constraint if exists bank_rules_action_check;
    alter table public.bank_rules add constraint bank_rules_action_check
      check (action in ('expense','ignore','explain'));
  end if;
end $$;

-- Financial year end (default 31 December) and the date the books start from.
alter table public.os_company_settings
  add column if not exists year_end_month smallint not null default 12 check (year_end_month between 1 and 12),
  add column if not exists year_end_day smallint not null default 31 check (year_end_day between 1 and 31),
  add column if not exists books_start_date date;

notify pgrst, 'reload schema';
