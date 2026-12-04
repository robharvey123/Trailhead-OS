-- Online (hosted) invoices, activity trail and automatic reminders.
-- Additive only: nullable or defaulted columns on invoices, one new table.
-- Public access is service-role only, in server code (lib/invoices/public.ts
-- and app/api/pay/*). There is deliberately NO anon policy on invoices or on
-- invoice_events.

-- 1. Share link, view tracking and reminder settings on invoices.
alter table public.invoices
  add column if not exists public_token text unique,
  add column if not exists published_at timestamptz,
  add column if not exists sent_at timestamptz,
  add column if not exists sent_to text[] not null default '{}',
  add column if not exists first_viewed_at timestamptz,
  add column if not exists last_viewed_at timestamptz,
  add column if not exists view_count integer not null default 0,
  -- Off for every existing invoice, so nothing is emailed to a client until
  -- Rob sends an invoice with reminders switched on.
  add column if not exists auto_reminders boolean not null default false,
  add column if not exists last_reminder_at timestamptz;

comment on column public.invoices.public_token is
  '256-bit base64url token for the client invoice page /pay/<token>. Null = no live link.';
comment on column public.invoices.auto_reminders is
  'When true the daily cron emails the client before and after the due date until the invoice is paid.';

-- 2. Activity trail: sent, viewed, reminders, card checkout, revoked.
create table if not exists public.invoice_events (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  type text not null check (type in ('published', 'sent', 'viewed', 'reminder', 'card_checkout', 'revoked', 'paid')),
  -- Reminder stage (pre_due, due, overdue_7, overdue_14, overdue_30, manual). One automatic reminder per stage.
  stage text,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_invoice_events_invoice_created on public.invoice_events(invoice_id, created_at desc);
create unique index if not exists idx_invoice_events_reminder_stage
  on public.invoice_events(invoice_id, stage)
  where type = 'reminder' and stage is not null and stage <> 'manual';

alter table public.invoice_events enable row level security;

drop policy if exists invoice_events_employee_rw on public.invoice_events;
create policy invoice_events_employee_rw on public.invoice_events
  for all to authenticated using (is_employee()) with check (is_employee());

drop policy if exists invoice_events_deny_sales on public.invoice_events;
create policy invoice_events_deny_sales on public.invoice_events
  as restrictive for all to authenticated
  using (not public.is_sales()) with check (not public.is_sales());

-- Backfill sent_at for invoices already out, so the activity panel has a start point.
update public.invoices
   set sent_at = coalesce(sent_at, updated_at)
 where status in ('sent', 'part_paid', 'paid', 'overdue')
   and sent_at is null;
