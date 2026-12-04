-- ============================================================================
-- Books, directors and equity: shareholders and directors, a director's loan
-- account each, dividends with their allocations, and salary journals.
--
-- shareholders           people who hold shares and/or are directors. Each can
--                        have their own loan account in the ledger (2501 up).
-- dividends              one row per dividend declared, posted as a journal:
--                        Dr 3200 Dividends, Cr each holder's loan account (or
--                        2400 Dividends payable when they have none).
-- dividend_allocations   who gets what, by shares held on the day.
-- journals.kind          gains 'dividend' and 'salary'.
--
-- Run after 20261205100000_books_ledger.sql. Owner/admin only. Idempotent.
-- ============================================================================

create table if not exists public.shareholders (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  address       text,
  is_director   boolean not null default false,
  shares        int not null default 0 check (shares >= 0),
  share_class   text not null default 'Ordinary',
  dla_code      text unique references public.ledger_accounts(code) on update cascade,
  archived      boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.dividends (
  id           uuid primary key default gen_random_uuid(),
  number       int generated always as identity,
  declared_on  date not null,
  share_class  text not null default 'Ordinary',
  per_share    numeric(14,6) not null check (per_share > 0),
  total        numeric(14,2) not null check (total > 0),
  journal_id   uuid references public.journals(id) on delete set null,
  note         text,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists public.dividend_allocations (
  id             uuid primary key default gen_random_uuid(),
  dividend_id    uuid not null references public.dividends(id) on delete cascade,
  shareholder_id uuid not null references public.shareholders(id) on delete restrict,
  shares         int not null check (shares > 0),
  amount         numeric(14,2) not null check (amount > 0)
);

create index if not exists idx_dividend_allocations_dividend on public.dividend_allocations(dividend_id);

alter table public.shareholders enable row level security;
alter table public.dividends enable row level security;
alter table public.dividend_allocations enable row level security;

drop policy if exists shareholders_admin_rw on public.shareholders;
create policy shareholders_admin_rw on public.shareholders
  for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists dividends_admin_rw on public.dividends;
create policy dividends_admin_rw on public.dividends
  for all to authenticated using (is_admin()) with check (is_admin());
drop policy if exists dividend_allocations_admin_rw on public.dividend_allocations;
create policy dividend_allocations_admin_rw on public.dividend_allocations
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists shareholders_updated_at on public.shareholders;
create trigger shareholders_updated_at before update on public.shareholders
  for each row execute function update_workspace_updated_at();

alter table public.journals drop constraint if exists journals_kind_check;
alter table public.journals add constraint journals_kind_check
  check (kind in ('manual','opening','dividend','salary'));

notify pgrst, 'reload schema';
