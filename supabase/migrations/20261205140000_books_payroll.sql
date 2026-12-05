-- ============================================================================
-- Books, payroll: employees, pay runs and payslips, worked out in the app and
-- filed with HMRC through Basic PAYE Tools (the app shows the FPS figures).
--
-- payroll_employees    who is on the payroll, with tax code, NI category,
--                      director status (annual earnings period) and loans.
-- pay_runs             one per tax month, posted as a 'salary' journal.
-- payslips             one per employee per run, with year to date figures.
-- os_company_settings  gains paye_reference, accounts_office_reference and
--                      employment_allowance.
-- ledger_accounts      gains 2230 Net wages payable (for staff without a
--                      director's loan account).
--
-- Run after 20261205130000_books_year_end.sql. Owner/admin only. Idempotent.
-- ============================================================================

create table if not exists public.payroll_employees (
  id                  uuid primary key default gen_random_uuid(),
  shareholder_id      uuid references public.shareholders(id) on delete set null,
  name                text not null,
  ni_number           text,
  date_of_birth       date,
  address             text,
  payroll_id          text,
  tax_code            text not null default '1257L',
  week1_month1        boolean not null default false,
  ni_category         text not null default 'A' check (ni_category in ('A','C','H','M','X')),
  is_director         boolean not null default false,
  director_since      date,
  student_loan_plan   text check (student_loan_plan in ('1','2','4','5')),
  postgrad_loan       boolean not null default false,
  annual_salary       numeric(14,2) not null default 0 check (annual_salary >= 0),
  start_date          date,
  leave_date          date,
  archived            boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.pay_runs (
  id            uuid primary key default gen_random_uuid(),
  tax_year      int not null,
  period        int not null check (period between 1 and 12),
  pay_date      date not null,
  employment_allowance numeric(14,2) not null default 0,
  journal_id    uuid references public.journals(id) on delete set null,
  fps_filed_on  date,
  note          text,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (tax_year, period)
);

create table if not exists public.payslips (
  id              uuid primary key default gen_random_uuid(),
  pay_run_id      uuid not null references public.pay_runs(id) on delete cascade,
  employee_id     uuid not null references public.payroll_employees(id) on delete restrict,
  gross           numeric(14,2) not null default 0,
  tax             numeric(14,2) not null default 0,
  employee_ni     numeric(14,2) not null default 0,
  employer_ni     numeric(14,2) not null default 0,
  student_loan    numeric(14,2) not null default 0,
  postgrad_loan   numeric(14,2) not null default 0,
  net             numeric(14,2) not null default 0,
  tax_code        text not null,
  ni_category     text not null,
  details         jsonb not null default '{}'::jsonb,
  unique (pay_run_id, employee_id)
);

create index if not exists idx_payslips_employee on public.payslips(employee_id);

alter table public.payroll_employees enable row level security;
alter table public.pay_runs enable row level security;
alter table public.payslips enable row level security;

drop policy if exists payroll_employees_admin_rw on public.payroll_employees;
create policy payroll_employees_admin_rw on public.payroll_employees
  for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists pay_runs_admin_rw on public.pay_runs;
create policy pay_runs_admin_rw on public.pay_runs
  for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists payslips_admin_rw on public.payslips;
create policy payslips_admin_rw on public.payslips
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists payroll_employees_updated_at on public.payroll_employees;
create trigger payroll_employees_updated_at before update on public.payroll_employees
  for each row execute function update_workspace_updated_at();

alter table public.os_company_settings
  add column if not exists paye_reference text,
  add column if not exists accounts_office_reference text,
  add column if not exists employment_allowance boolean not null default false;

insert into public.ledger_accounts (code, name, type, subtype, system, sort_order) values
  ('2230', 'Net wages payable', 'liability', 'current_liability', false, 2230)
on conflict (code) do nothing;

notify pgrst, 'reload schema';
