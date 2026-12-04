-- ============================================================================
-- Books, year end: fixed assets, accruals and prepayments, the lock date, and
-- corporation tax journals.
--
-- fixed_assets          the asset register. Depreciation is worked out from it
--                       every time the books are read: Dr 7100, Cr the asset's
--                       depreciation account, at each month end.
-- period_adjustments    accruals, prepayments, deferred and accrued income at a
--                       period end. Each posts on its date and reverses the
--                       next day.
-- os_company_settings.lock_date
--                       nothing dated on or before it can be added, changed or
--                       removed in journals, bills, assets or adjustments.
-- journals.kind         gains 'tax' (the corporation tax provision).
--
-- Run after the bills migration. Owner/admin only. Idempotent.
-- ============================================================================

-- More fixed asset classes.
insert into public.ledger_accounts (code, name, type, subtype, system, sort_order) values
  ('0020', 'Furniture and fittings',              'asset', 'fixed_asset', false, 20),
  ('0021', 'Furniture and fittings depreciation', 'asset', 'fixed_asset', false, 21),
  ('0050', 'Motor vehicles',                      'asset', 'fixed_asset', false, 50),
  ('0051', 'Motor vehicles depreciation',         'asset', 'fixed_asset', false, 51),
  ('1170', 'Accrued income',                      'asset', 'current_asset', false, 1170)
on conflict (code) do nothing;

create table if not exists public.fixed_assets (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  purchase_date      date not null,
  cost               numeric(14,2) not null check (cost > 0),
  residual           numeric(14,2) not null default 0 check (residual >= 0),
  asset_code         text not null references public.ledger_accounts(code) on update cascade,
  depreciation_code  text not null references public.ledger_accounts(code) on update cascade,
  method             text not null default 'straight_line' check (method in ('straight_line','reducing_balance')),
  life_months        int check (life_months is null or life_months between 1 and 600),
  rate_percent       numeric(6,2) check (rate_percent is null or (rate_percent > 0 and rate_percent <= 100)),
  disposed_on        date,
  notes              text,
  created_by         uuid references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (residual < cost),
  check (disposed_on is null or disposed_on >= purchase_date),
  check ((method = 'straight_line' and life_months is not null) or (method = 'reducing_balance' and rate_percent is not null))
);

create table if not exists public.period_adjustments (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('accrual','prepayment','deferred_income','accrued_income')),
  date          date not null,
  account_code  text not null references public.ledger_accounts(code) on update cascade,
  amount        numeric(14,2) not null check (amount > 0),
  description   text not null,
  reverse       boolean not null default true,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_period_adjustments_date on public.period_adjustments(date);

alter table public.fixed_assets enable row level security;
alter table public.period_adjustments enable row level security;
drop policy if exists fixed_assets_admin_rw on public.fixed_assets;
create policy fixed_assets_admin_rw on public.fixed_assets
  for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists period_adjustments_admin_rw on public.period_adjustments;
create policy period_adjustments_admin_rw on public.period_adjustments
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists fixed_assets_updated_at on public.fixed_assets;
create trigger fixed_assets_updated_at before update on public.fixed_assets
  for each row execute function update_workspace_updated_at();
drop trigger if exists period_adjustments_updated_at on public.period_adjustments;
create trigger period_adjustments_updated_at before update on public.period_adjustments
  for each row execute function update_workspace_updated_at();

alter table public.journals drop constraint if exists journals_kind_check;
alter table public.journals add constraint journals_kind_check
  check (kind in ('manual','opening','dividend','salary','tax'));

alter table public.os_company_settings
  add column if not exists lock_date date;

-- ── Lock date ───────────────────────────────────────────────────────────────

create or replace function public.books_assert_open(d date)
returns void language plpgsql stable as $$
declare
  locked date;
begin
  if d is null then return; end if;
  select lock_date into locked from public.os_company_settings where key = 'default';
  if locked is not null and d <= locked then
    raise exception 'The books are locked up to %. Change the lock date to edit this.', to_char(locked, 'DD Mon YYYY')
      using errcode = 'P0001';
  end if;
end $$;

create or replace function public.books_lock_guard()
returns trigger language plpgsql as $$
declare
  cols text[] := string_to_array(tg_argv[0], ',');
  c text;
begin
  foreach c in array cols loop
    if tg_op in ('UPDATE','DELETE') then
      perform public.books_assert_open((to_jsonb(old) ->> c)::date);
    end if;
    if tg_op in ('INSERT','UPDATE') then
      perform public.books_assert_open((to_jsonb(new) ->> c)::date);
    end if;
  end loop;
  return coalesce(new, old);
end $$;

-- Journal lines take the date of their journal.
create or replace function public.books_lock_guard_lines()
returns trigger language plpgsql as $$
declare
  jd date;
begin
  select date into jd from public.journals where id = coalesce(new.journal_id, old.journal_id);
  perform public.books_assert_open(jd);
  return coalesce(new, old);
end $$;

-- A bill dated in a locked period can still be paid after it; only its own
-- figures are frozen.
create or replace function public.books_lock_guard_bills()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    perform public.books_assert_open(new.issue_date);
    perform public.books_assert_open(new.paid_personally_on);
  elsif tg_op = 'DELETE' then
    perform public.books_assert_open(old.issue_date);
    perform public.books_assert_open(old.paid_personally_on);
  else
    if (new.issue_date, new.net, new.vat, new.currency, new.fx_rate_to_gbp, new.ledger_account_code, new.void)
       is distinct from (old.issue_date, old.net, old.vat, old.currency, old.fx_rate_to_gbp, old.ledger_account_code, old.void) then
      perform public.books_assert_open(old.issue_date);
      perform public.books_assert_open(new.issue_date);
    end if;
    if (new.paid_personally_on, new.paid_personally_code) is distinct from (old.paid_personally_on, old.paid_personally_code) then
      perform public.books_assert_open(old.paid_personally_on);
      perform public.books_assert_open(new.paid_personally_on);
    end if;
  end if;
  return coalesce(new, old);
end $$;

-- Likewise an asset bought in a locked period can still be disposed of later.
create or replace function public.books_lock_guard_assets()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    perform public.books_assert_open(new.purchase_date);
  elsif tg_op = 'DELETE' then
    perform public.books_assert_open(old.purchase_date);
  else
    if (new.purchase_date, new.cost, new.residual, new.asset_code, new.depreciation_code, new.method, new.life_months, new.rate_percent)
       is distinct from (old.purchase_date, old.cost, old.residual, old.asset_code, old.depreciation_code, old.method, old.life_months, old.rate_percent) then
      perform public.books_assert_open(old.purchase_date);
      perform public.books_assert_open(new.purchase_date);
    end if;
    if new.disposed_on is distinct from old.disposed_on then
      perform public.books_assert_open(old.disposed_on);
      perform public.books_assert_open(new.disposed_on);
    end if;
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists journals_lock on public.journals;
create trigger journals_lock before insert or update or delete on public.journals
  for each row execute function public.books_lock_guard('date');
drop trigger if exists journal_lines_lock on public.journal_lines;
create trigger journal_lines_lock before insert or update or delete on public.journal_lines
  for each row execute function public.books_lock_guard_lines();
drop trigger if exists bills_lock on public.bills;
create trigger bills_lock before insert or update or delete on public.bills
  for each row execute function public.books_lock_guard_bills();
drop trigger if exists fixed_assets_lock on public.fixed_assets;
create trigger fixed_assets_lock before insert or update or delete on public.fixed_assets
  for each row execute function public.books_lock_guard_assets();
drop trigger if exists period_adjustments_lock on public.period_adjustments;
create trigger period_adjustments_lock before insert or update or delete on public.period_adjustments
  for each row execute function public.books_lock_guard('date');

notify pgrst, 'reload schema';
