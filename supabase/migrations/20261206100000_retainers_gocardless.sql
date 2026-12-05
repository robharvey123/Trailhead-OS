-- ============================================================================
-- Monthly retainers collected by GoCardless Direct Debit.
--
-- service_packages      the catalogue: SEO, hosting, maintenance and so on,
--                       each with a monthly price. Quote lines can be picked
--                       from it and marked monthly.
-- retainers             one per client agreement. Raises an invoice every
--                       month on its billing day and collects it by Direct
--                       Debit (GoCardless mandate) or bank transfer.
-- retainer_lines        what the retainer bills each month.
-- gocardless_payments   one row per collection attempt against an invoice.
-- gocardless_payouts    GoCardless payouts to the bank, with the fees taken.
-- gocardless_events     webhook events already handled (replay guard).
--
-- invoices.retainer_id / retainer_period_start tie a monthly invoice to its
-- retainer; the unique index makes the monthly run idempotent.
-- invoice_payments.method gains 'direct_debit'.
-- ledger_accounts gains 1260 GoCardless clearing.
--
-- Same access as invoices: employees read and write, the sales seat is denied.
-- Idempotent: safe to run more than once.
-- ============================================================================

-- ── Package catalogue ───────────────────────────────────────────────────────
create table if not exists public.service_packages (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  category      text not null default 'other' check (category in ('seo','hosting','maintenance','other')),
  -- Client-facing description, shown on the proposal card.
  description   text,
  monthly_price numeric(12,2) not null default 0 check (monthly_price >= 0),
  active        boolean not null default true,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

drop trigger if exists service_packages_updated_at on public.service_packages;
create trigger service_packages_updated_at before update on public.service_packages
  for each row execute function update_workspace_updated_at();

-- ── Retainers ───────────────────────────────────────────────────────────────
create table if not exists public.retainers (
  id                      uuid primary key default gen_random_uuid(),
  title                   text not null,
  account_id              uuid references public.accounts(id) on delete set null,
  contact_id              uuid references public.contacts(id) on delete set null,
  workstream_id           uuid references public.workstreams(id) on delete set null,
  quote_id                uuid references public.quotes(id) on delete set null,
  -- draft: not billing yet. active: bills monthly. paused: skips months.
  -- cancelled: stopped for good.
  status                  text not null default 'active' check (status in ('draft','active','paused','cancelled')),
  collection_method       text not null default 'direct_debit' check (collection_method in ('direct_debit','bank_transfer')),
  vat_rate                numeric(5,2) not null default 0,
  currency                text not null default 'GBP' check (currency = 'GBP'),
  -- Day of the month the invoice is raised and collected (1 to 28).
  billing_day             int not null default 1 check (billing_day between 1 and 28),
  start_date              date not null default current_date,
  end_date                date,
  next_invoice_date       date,
  -- Days between the invoice date and its due date (bank transfer only;
  -- Direct Debit invoices fall due on the collection date).
  payment_terms_days      int not null default 14 check (payment_terms_days between 0 and 90),
  -- Email the invoice to the client when it is raised.
  auto_send               boolean not null default true,
  notes                   text,
  -- Client Direct Debit setup page: /direct-debit/<token>.
  public_token            text unique,
  signer_name             text,
  signer_email            text,
  -- GoCardless
  gocardless_billing_request_id text,
  gocardless_customer_id  text,
  gocardless_mandate_id   text,
  mandate_status          text,
  mandate_reference       text,
  mandate_next_possible_charge_date date,
  last_invoiced_at        timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create unique index if not exists idx_retainers_quote on public.retainers(quote_id) where quote_id is not null;
create index if not exists idx_retainers_due on public.retainers(status, next_invoice_date);
create index if not exists idx_retainers_mandate on public.retainers(gocardless_mandate_id);
create index if not exists idx_retainers_billing_request on public.retainers(gocardless_billing_request_id);

drop trigger if exists retainers_updated_at on public.retainers;
create trigger retainers_updated_at before update on public.retainers
  for each row execute function update_workspace_updated_at();

create table if not exists public.retainer_lines (
  id            uuid primary key default gen_random_uuid(),
  retainer_id   uuid not null references public.retainers(id) on delete cascade,
  package_id    uuid references public.service_packages(id) on delete set null,
  description   text not null,
  qty           numeric(12,2) not null default 1 check (qty > 0),
  unit_price    numeric(12,2) not null check (unit_price >= 0),
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists idx_retainer_lines_retainer on public.retainer_lines(retainer_id, sort_order);

-- ── Invoices raised by a retainer ───────────────────────────────────────────
alter table public.invoices add column if not exists retainer_id uuid references public.retainers(id) on delete set null;
alter table public.invoices add column if not exists retainer_period_start date;
create unique index if not exists idx_invoices_retainer_period
  on public.invoices(retainer_id, retainer_period_start)
  where retainer_id is not null and retainer_period_start is not null and deleted_at is null;

-- ── GoCardless payments, payouts and events ─────────────────────────────────
create table if not exists public.gocardless_payments (
  id                     uuid primary key default gen_random_uuid(),
  gocardless_payment_id  text not null unique,
  invoice_id             uuid references public.invoices(id) on delete set null,
  retainer_id            uuid references public.retainers(id) on delete set null,
  mandate_id             text not null,
  amount                 numeric(12,2) not null check (amount > 0),
  currency               text not null default 'GBP',
  charge_date            date,
  status                 text not null default 'pending_submission',
  failure_reason         text,
  retry_count            int not null default 0,
  -- When the cron should ask GoCardless to retry a failed collection.
  retry_due_on           date,
  payout_id              text,
  invoice_payment_id     uuid references public.invoice_payments(id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists idx_gocardless_payments_invoice on public.gocardless_payments(invoice_id);
create index if not exists idx_gocardless_payments_retry on public.gocardless_payments(retry_due_on) where retry_due_on is not null;

drop trigger if exists gocardless_payments_updated_at on public.gocardless_payments;
create trigger gocardless_payments_updated_at before update on public.gocardless_payments
  for each row execute function update_workspace_updated_at();

create table if not exists public.gocardless_payouts (
  id                    uuid primary key default gen_random_uuid(),
  gocardless_payout_id  text not null unique,
  amount                numeric(12,2) not null,
  -- Fees GoCardless kept (VAT included), in pounds.
  deducted_fees         numeric(12,2) not null default 0,
  currency              text not null default 'GBP',
  arrival_date          date,
  reference             text,
  status                text,
  bank_transaction_id   uuid references public.bank_transactions(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

drop trigger if exists gocardless_payouts_updated_at on public.gocardless_payouts;
create trigger gocardless_payouts_updated_at before update on public.gocardless_payouts
  for each row execute function update_workspace_updated_at();

create table if not exists public.gocardless_events (
  id            text primary key,
  resource_type text not null,
  action        text not null,
  payload       jsonb not null default '{}'::jsonb,
  processed_at  timestamptz,
  error         text,
  created_at    timestamptz not null default now()
);

-- ── Invoice payments: Direct Debit ──────────────────────────────────────────
alter table public.invoice_payments drop constraint if exists invoice_payments_method_check;
alter table public.invoice_payments add constraint invoice_payments_method_check
  check (method in ('bank_transfer','stripe','card','cash','cheque','other','direct_debit'));
alter table public.invoice_payments add column if not exists gocardless_payment_id text;
create unique index if not exists idx_invoice_payments_gocardless
  on public.invoice_payments(gocardless_payment_id) where gocardless_payment_id is not null;

-- ── Ledger: GoCardless clearing ─────────────────────────────────────────────
-- Direct Debit payments land here (Dr 1260, Cr Trade debtors), GoCardless fees
-- come out (Dr 6800, Cr 1260) and the payout bank line is explained to it
-- (Dr bank, Cr 1260). It sits at nil once a payout is in.
do $$
begin
  if to_regclass('public.ledger_accounts') is not null then
    insert into public.ledger_accounts (code, name, type, subtype, system, sort_order)
    values ('1260', 'GoCardless clearing', 'asset', 'current_asset', true, 1260)
    on conflict (code) do nothing;
  end if;
end $$;

-- ── Access ──────────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['service_packages','retainers','retainer_lines','gocardless_payments','gocardless_payouts','gocardless_events']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_employee_rw', t);
    execute format('create policy %I on public.%I for all to authenticated using (is_employee()) with check (is_employee())', t || '_employee_rw', t);
    execute format('drop policy if exists %I on public.%I', t || '_deny_sales', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (not public.is_sales()) with check (not public.is_sales())', t || '_deny_sales', t);
  end loop;
end $$;

-- ── Starter catalogue (only when empty) ─────────────────────────────────────
insert into public.service_packages (name, category, description, monthly_price, sort_order)
select * from (values
  ('SEO package', 'seo', 'Monthly SEO: technical fixes, content and a ranking report.', 0::numeric, 1),
  ('Hosting package', 'hosting', 'Managed hosting, SSL, backups and uptime monitoring.', 0::numeric, 2),
  ('Maintenance package', 'maintenance', 'Updates, security patches and small changes each month.', 0::numeric, 3)
) as v(name, category, description, monthly_price, sort_order)
where not exists (select 1 from public.service_packages);
