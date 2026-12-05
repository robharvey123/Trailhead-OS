-- ============================================================================
-- Books reporting: tag bills and bank lines with who they are for, and save
-- custom reports.
--
-- bills.account_id / engagement_id / project_id
-- bank_transactions.account_id / engagement_id / project_id
--     Optional. Invoices and expenses already carry these; with bills and bank
--     lines too, profit by client, engagement and project covers every cost.
--
-- saved_reports
--     A named report: which report, and the query it runs with (period,
--     comparison, filters, grouping). Pinned ones show on the Books overview.
--     A schedule emails it as PDF and Excel: weekly on a weekday, or monthly
--     or quarterly on a day of the month, for the last complete period. The
--     daily books-reports cron sends what is due and moves next_send_on on.
--
-- Owner/admin only. Additive and idempotent: the reports work before it runs,
-- they just cannot be saved and bills and bank lines stay untagged.
-- ============================================================================

alter table public.bills
  add column if not exists account_id    uuid references public.accounts(id)    on delete set null,
  add column if not exists engagement_id uuid references public.engagements(id) on delete set null,
  add column if not exists project_id    uuid references public.projects(id)    on delete set null;

alter table public.bank_transactions
  add column if not exists account_id    uuid references public.accounts(id)    on delete set null,
  add column if not exists engagement_id uuid references public.engagements(id) on delete set null,
  add column if not exists project_id    uuid references public.projects(id)    on delete set null;

create index if not exists idx_bills_engagement on public.bills(engagement_id) where engagement_id is not null;
create index if not exists idx_bank_transactions_engagement on public.bank_transactions(engagement_id) where engagement_id is not null;

create table if not exists public.saved_reports (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 120),
  report_key  text not null,
  params      jsonb not null default '{}'::jsonb,
  pinned      boolean not null default false,
  sort_order  int not null default 0,
  schedule    text not null default 'none' check (schedule in ('none', 'weekly', 'monthly', 'quarterly')),
  schedule_day int not null default 1 check (schedule_day between 1 and 28),
  recipients  text[] not null default '{}',
  formats     text[] not null default '{pdf,xlsx}',
  next_send_on date,
  last_sent_at timestamptz,
  last_error  text,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_saved_reports_due on public.saved_reports(next_send_on) where schedule <> 'none';

alter table public.saved_reports enable row level security;
drop policy if exists saved_reports_admin_rw on public.saved_reports;
create policy saved_reports_admin_rw on public.saved_reports
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists saved_reports_updated_at on public.saved_reports;
create trigger saved_reports_updated_at before update on public.saved_reports
  for each row execute function update_workspace_updated_at();

notify pgrst, 'reload schema';
