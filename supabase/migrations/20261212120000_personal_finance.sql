-- ============================================================================
-- Personal finance (/personal): Rob's own money, walled off from the company.
--
-- personal_connections   one row per link: a bank consent (Enable Banking),
--                        an exchange API key (Coinbase, Kraken, Binance), a
--                        public wallet address (BTC, ETH, SOL) or a manual
--                        group.
-- personal_secrets       exchange API keys, AES-256-GCM encrypted with
--                        APP_ENCRYPTION_KEY. Service role only.
-- personal_accounts      one row per balance: a bank account, a card, one
--                        crypto asset on an exchange or wallet, or a manual
--                        asset or debt (house, pension, mortgage).
-- personal_transactions  bank transactions. Category, transfer and director's
--                        loan review are Rob's own decisions: the sync never
--                        overwrites them once set.
-- personal_snapshots     one row per day: net worth, for the trend chart.
--
-- Owner only. is_owner() is true for the profile with role 'owner' and nobody
-- else: not admin, not the Sales Lead or Team seats. Nothing here is read by
-- Books, reports, the MCP connector or any team page, and nothing posts to
-- the ledger. Idempotent: safe to run twice.
-- ============================================================================

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(app_user_role() = 'owner', false);
$$;

create table if not exists public.personal_connections (
  id                    uuid primary key default gen_random_uuid(),
  kind                  text not null check (kind in ('bank', 'exchange', 'wallet', 'manual')),
  provider              text not null,
  label                 text not null,
  status                text not null default 'active'
                          check (status in ('pending', 'active', 'expired', 'error', 'revoked')),
  -- Bank: Enable Banking session and consent window.
  auth_state            text unique,
  bank_name             text,
  bank_country          text,
  session_id            text,
  consent_expires_at    timestamptz,
  -- Wallet: public address. Exchange keys live in personal_secrets.
  address               text,
  last_synced_at        timestamptz,
  last_error            text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table if not exists public.personal_accounts (
  id                    uuid primary key default gen_random_uuid(),
  connection_id         uuid references public.personal_connections(id) on delete cascade,
  -- Stable id: the bank's identification hash (same across consent renewals),
  -- the asset ticker on an exchange. provider_ref is the current session's uid.
  external_id           text,
  provider_ref          text,
  name                  text not null,
  kind                  text not null default 'current'
                          check (kind in ('current', 'savings', 'credit_card', 'crypto', 'investment', 'pension', 'property', 'vehicle', 'loan', 'mortgage', 'other')),
  -- Currency code for cash, ticker for crypto.
  asset                 text not null default 'GBP',
  quantity              numeric(28, 10) not null default 0,
  price_gbp             numeric(20, 8),
  value_gbp             numeric(14, 2),
  is_liability          boolean not null default false,
  include_in_net_worth  boolean not null default true,
  manual                boolean not null default false,
  notes                 text,
  balance_at            timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (connection_id, external_id)
);
create index if not exists idx_personal_accounts_connection on public.personal_accounts (connection_id);

create table if not exists public.personal_transactions (
  id                    uuid primary key default gen_random_uuid(),
  account_id            uuid not null references public.personal_accounts(id) on delete cascade,
  external_id           text not null,
  booked_on             date not null,
  amount                numeric(14, 2) not null,           -- signed: money in > 0, money out < 0
  currency              text not null default 'GBP',
  description           text,
  counterparty          text,
  pending               boolean not null default false,
  category              text,
  category_set_by       text check (category_set_by in ('auto', 'rob')),
  is_transfer           boolean not null default false,
  -- Director's loan review. 'possible' is set by the sync; Rob confirms or
  -- dismisses. Confirming records the decision only: it never posts to Books.
  dla_status            text check (dla_status in ('possible', 'confirmed', 'dismissed')),
  dla_reason            text,
  dla_bank_transaction_id uuid references public.bank_transactions(id) on delete set null,
  dla_reviewed_at       timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (account_id, external_id)
);
create index if not exists idx_personal_tx_booked on public.personal_transactions (booked_on desc);
create index if not exists idx_personal_tx_dla on public.personal_transactions (dla_status) where dla_status is not null;

create table if not exists public.personal_snapshots (
  day                   date primary key,
  assets_gbp            numeric(14, 2) not null default 0,
  liabilities_gbp       numeric(14, 2) not null default 0,
  net_worth_gbp         numeric(14, 2) not null default 0,
  cash_gbp              numeric(14, 2) not null default 0,
  crypto_gbp            numeric(14, 2) not null default 0,
  created_at            timestamptz not null default now()
);

alter table public.personal_connections enable row level security;
alter table public.personal_accounts enable row level security;
alter table public.personal_transactions enable row level security;
alter table public.personal_snapshots enable row level security;

-- Owner only, every operation. The sync runs with the service role.
drop policy if exists "owner only" on public.personal_connections;
create policy "owner only" on public.personal_connections for all using (is_owner()) with check (is_owner());
drop policy if exists "owner only" on public.personal_accounts;
create policy "owner only" on public.personal_accounts for all using (is_owner()) with check (is_owner());
drop policy if exists "owner only" on public.personal_transactions;
create policy "owner only" on public.personal_transactions for all using (is_owner()) with check (is_owner());
drop policy if exists "owner only" on public.personal_snapshots;
create policy "owner only" on public.personal_snapshots for all using (is_owner()) with check (is_owner());

-- Exchange API keys, encrypted. RLS on with no policy: only the service role
-- (server code, after an owner check) can read or write it. The browser never
-- sees a key, even signed in as owner.
create table if not exists public.personal_secrets (
  connection_id         uuid primary key references public.personal_connections(id) on delete cascade,
  credentials_encrypted text not null,
  created_at            timestamptz not null default now()
);
alter table public.personal_secrets enable row level security;
