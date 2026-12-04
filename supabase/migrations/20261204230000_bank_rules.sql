-- Saved rules for the bank feed: "lines like this are always coded like that".
-- A rule matches on the grouping key the feed already uses (merchant or
-- reference with numbers and dates removed). Safe to run more than once.

create table if not exists public.bank_rules (
  id uuid primary key default gen_random_uuid(),
  match_key text not null,
  direction text not null default 'out' check (direction in ('in','out')),
  action text not null check (action in ('expense','ignore')),
  category text check (category is null or category in ('travel','software','equipment','meals','subscriptions','other')),
  vat_code text check (vat_code is null or vat_code in ('standard','reduced','zero','exempt','outside_scope','reverse_charge')),
  billable boolean not null default false,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (match_key, direction)
);

alter table public.bank_rules enable row level security;

drop policy if exists bank_rules_admin_rw on public.bank_rules;
create policy bank_rules_admin_rw on public.bank_rules
  for all to authenticated using (is_admin()) with check (is_admin());

notify pgrst, 'reload schema';
