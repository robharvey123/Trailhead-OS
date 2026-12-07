-- ============================================================================
-- One list for costs: the Books chart of accounts.
--
-- Until now an expense had one of six fixed categories (travel, software,
-- equipment, meals, subscriptions, other) that the ledger mapped onto a
-- nominal account in code. From here every expense, bank rule and bank line
-- suggestion carries a nominal account code instead, so the Expenses page and
-- Books always agree.
--
-- 1. expenses.ledger_account_code is filled for every row from its category
--    and becomes required. category stays only as a legacy column: it is no
--    longer checked or shown, and a trigger turns an old category name into an
--    account code for anything that still sends one.
-- 2. bank_rules: expense rules get the account code of their category.
-- 3. bank_transactions.suggested_account_code replaces suggested_category.
-- 4. Data fix: payments to Robert and Francesca Harvey that were added as
--    expenses become bank lines explained straight to the right account
--    (director's loan, dividends, salary, other debtors), and the manual
--    reclass journals that patched them in the ledger are deleted. Tide plan
--    fees and transaction fees move to 6800 Bank charges.
--
-- Run once in the Supabase SQL editor, before deploying the app change.
-- Idempotent: safe to run more than once.
-- ============================================================================

-- ── 1. Expenses ─────────────────────────────────────────────────────────────

alter table public.expenses drop constraint if exists expenses_category_check;
alter table public.expenses alter column category drop not null;
alter table public.expenses alter column category drop default;

-- The old category names, as account codes. Also accepts a code as is.
create or replace function public.expense_account_for(cat text) returns text
language sql immutable as $$
  select case
    when cat ~ '^[0-9]{4}$' then cat
    when cat = 'travel' then '6000'
    when cat = 'meals' then '6010'
    when cat = 'software' then '6100'
    when cat = 'subscriptions' then '6110'
    when cat = 'equipment' then '6200'
    else '6900'
  end
$$;

update public.expenses
   set ledger_account_code = public.expense_account_for(category)
 where ledger_account_code is null;

create or replace function public.expenses_fill_account() returns trigger
language plpgsql as $$
begin
  if new.ledger_account_code is null then
    new.ledger_account_code := public.expense_account_for(new.category);
  end if;
  return new;
end $$;

drop trigger if exists expenses_fill_account on public.expenses;
create trigger expenses_fill_account before insert or update on public.expenses
  for each row execute function public.expenses_fill_account();

alter table public.expenses alter column ledger_account_code set default '6900';
alter table public.expenses alter column ledger_account_code set not null;

create index if not exists idx_expenses_ledger_account on public.expenses(ledger_account_code);

comment on column public.expenses.category is 'Legacy. Use ledger_account_code. Kept so old clients can still send a category name.';

-- ── 2. Bank rules ───────────────────────────────────────────────────────────

do $$
begin
  if to_regclass('public.bank_rules') is not null then
    alter table public.bank_rules drop constraint if exists bank_rules_category_check;
    update public.bank_rules
       set ledger_account_code = public.expense_account_for(category)
     where action = 'expense' and ledger_account_code is null;
  end if;
end $$;

-- ── 3. Bank line suggestions ────────────────────────────────────────────────

alter table public.bank_transactions
  add column if not exists suggested_account_code text references public.ledger_accounts(code) on update cascade;

update public.bank_transactions
   set suggested_account_code = public.expense_account_for(suggested_category)
 where suggested_account_code is null and suggested_category is not null;

create or replace function public.bank_transactions_fill_suggestion() returns trigger
language plpgsql as $$
begin
  if new.suggested_account_code is null and new.suggested_category is not null then
    new.suggested_account_code := public.expense_account_for(new.suggested_category);
  end if;
  return new;
end $$;

drop trigger if exists bank_transactions_fill_suggestion on public.bank_transactions;
create trigger bank_transactions_fill_suggestion before insert or update on public.bank_transactions
  for each row execute function public.bank_transactions_fill_suggestion();

-- ── 4. Data fix: payments to the directors and family ───────────────────────
-- Each row: the expense, its bank line and the account it belongs in.
-- 2501 Loan account, Robert Harvey; 3200 Dividends; 7000 Directors' salaries;
-- 1160 Other debtors (loans to Francesca Harvey).

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('cd56a7cf-1ee2-4419-b670-033fc3fe9be8'::uuid, '3200'), -- 24 Jul Dividend 1,836.00
      ('038ccfcb-88b2-4c09-9d51-d28abe75157d'::uuid, '7000'), -- 24 Jul July salary 1,396.00
      ('9df25131-487f-4e1a-afa8-1282ec394794'::uuid, '3200'), -- 21 Aug Dividend 2,000.00
      ('7a18d9c0-b6ce-477c-b673-80bf0671c404'::uuid, '7000'), -- 21 Aug Aug salary 1,396.00
      ('a28f0907-ef6a-405c-853d-e2f2f1ede38a'::uuid, '1160'), -- 18 Sep Francesca loan 100.00
      ('9a489f75-d3bf-415d-9700-42f2cd170a39'::uuid, '1160'), -- 20 Sep Francesca loan 50.00
      ('f5f19963-6e00-41a6-99ba-9d61c5f72f5b'::uuid, '1160'), -- 24 Sep Francesca loan 100.00
      ('2fd8dbfb-e841-44bc-aab7-c4203a4b9b2a'::uuid, '1160'), -- 27 Sep Francesca loan 50.00
      ('47932733-425b-4c92-ac62-82e3096bd622'::uuid, '1160'), -- 28 Sep Francesca loan 20.00
      ('57257173-b0d3-4ee3-a363-01a1da1aab30'::uuid, '1160'), -- 30 Sep Francesca loan 13.00
      ('1d573175-e359-4256-b2c5-bd475dc3304f'::uuid, '2501'), -- 24 Sep Rob, ref Expenses 100.00
      ('b6967c37-8af3-4781-8fc6-35159ee3f04f'::uuid, '2501'), -- 6 Oct To Robert Harvey 7,000.00
      ('9a3c5f8b-e129-4872-8438-c0664e7bfd51'::uuid, '2501'), -- 16 Oct To Robert Harvey 50.00
      ('810f7398-be74-4650-88c1-cfac6dc83ba1'::uuid, '2501'), -- 19 Oct To Robert Harvey 12.00
      ('c55420fb-6b3b-4ab3-85de-9ce3765bca8c'::uuid, '2501'), -- 19 Oct Rob, ref Expenses 10.00
      ('b2cb2e33-aa6a-4286-af8e-3f2826b049da'::uuid, '2501'), -- 30 Oct Rob, ref Expenses 6,600.00
      ('ba491598-7510-4c9a-812d-c55c9af06bcb'::uuid, '2501')  -- 27 Nov Rob, ref Expenses 2,700.00
    ) as v(expense_id, code)
  loop
    if not exists (select 1 from public.ledger_accounts where code = r.code) then
      raise exception 'Account % is missing from the chart of accounts', r.code;
    end if;
    update public.bank_transactions t
       set review_status = 'explained',
           ledger_account_code = r.code,
           expense_id = null
      from public.expenses e
     where e.id = r.expense_id and t.id = e.bank_transaction_id;
    delete from public.expenses where id = r.expense_id;
  end loop;

  -- The journals that patched those expenses in the ledger. The explained bank
  -- lines above now post the same thing, so these would double count.
  delete from public.journals where id in (
    '6c8620a3-6b56-4041-b072-43850ab1bf2d', -- Reclass July dividend and salary
    '73c7c58f-acc8-409e-9b66-7ba62d9abb89', -- Reclass August dividend and salary
    '92ec6f86-3bb4-4c9b-890e-75d9222c521e', -- Loans to Francesca Harvey
    '2c4026d0-8006-4072-a8eb-8087117f54cc', -- Reclass 6 Oct payment to DLA
    'ee77ea28-c827-4a4b-bc5d-c36220c74637', -- Reclass small payments to DLA
    '223c674f-47f1-4c1c-b93c-f7d4effad130', -- Reclass 30 Oct payment to DLA
    '38068c78-44ce-4de8-8394-74a475b4c391', -- Reclass 27 Nov payment to DLA
    'df7ba4a6-a8f4-4311-8d8c-29f7c35ba74d'  -- Reclass Tide Company Pro plan fees
  );
end $$;

-- Tide account plan and transaction fees are bank charges.
update public.expenses
   set ledger_account_code = '6800'
 where ledger_account_code <> '6800'
   and (description ilike 'Company Pro plan fee%'
     or description ilike 'ref: Pro plan subscription%'
     or description ilike 'ref: Tide fee for the transaction%');

notify pgrst, 'reload schema';
