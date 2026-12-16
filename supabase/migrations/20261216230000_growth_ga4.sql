-- ============================================================================
-- Growth: Google Analytics 4 per site
--
-- The nightly /api/cron/ga4-sync reads each site's GA4 property through the
-- Google Analytics Data API, signed in as the OS service account (the same key
-- as Google Drive). Rob gives that service account Viewer access on each GA4
-- property; the OS finds the property by the site's web stream URL, or uses
-- the ID typed on the site's Growth settings.
--
--   seo_sites.ga4_property_id  numeric GA4 property ID ("properties/" prefix not stored)
--   seo_ga4_daily              users, sessions, engagement and key events per day (90 days)
--   seo_ga4_summary            exact totals for the last 28 days and the 28 before
--                              (unique users cannot be summed from daily rows)
--   seo_ga4_breakdown          the same two windows split by channel, source / medium,
--                              landing page and event; replaced on every sync
--
-- Safe to run twice.
-- ============================================================================

alter table public.seo_sites add column if not exists ga4_property_id text;
alter table public.seo_sites add column if not exists last_ga4_sync_at timestamptz;
alter table public.seo_sites add column if not exists last_ga4_error text;
alter table public.seo_sites add column if not exists last_ga4_error_at timestamptz;

create table if not exists public.seo_ga4_daily (
  site_id uuid not null references public.seo_sites(id) on delete cascade,
  date date not null,
  users int not null default 0,
  new_users int not null default 0,
  sessions int not null default 0,
  engaged_sessions int not null default 0,
  key_events numeric not null default 0,
  primary key (site_id, date)
);

create table if not exists public.seo_ga4_summary (
  site_id uuid not null references public.seo_sites(id) on delete cascade,
  period text not null check (period in ('current', 'prior')),
  date_from date not null,
  date_to date not null,
  users int not null default 0,
  new_users int not null default 0,
  sessions int not null default 0,
  engaged_sessions int not null default 0,
  engagement_rate numeric,
  avg_session_seconds numeric,
  key_events numeric not null default 0,
  synced_at timestamptz not null default now(),
  primary key (site_id, period)
);

create table if not exists public.seo_ga4_breakdown (
  site_id uuid not null references public.seo_sites(id) on delete cascade,
  period text not null check (period in ('current', 'prior')),
  kind text not null check (kind in ('channel', 'source', 'landing_page', 'event')),
  key text not null,
  users int not null default 0,
  new_users int not null default 0,
  sessions int not null default 0,
  engaged_sessions int not null default 0,
  key_events numeric not null default 0,
  event_count int not null default 0,
  synced_at timestamptz not null default now(),
  primary key (site_id, period, kind, key)
);

create index if not exists seo_ga4_daily_date_idx on public.seo_ga4_daily (date);

alter table public.seo_ga4_daily enable row level security;
alter table public.seo_ga4_summary enable row level security;
alter table public.seo_ga4_breakdown enable row level security;

drop policy if exists seo_ga4_daily_admin_rw on public.seo_ga4_daily;
create policy seo_ga4_daily_admin_rw on public.seo_ga4_daily for all to authenticated
  using (is_admin()) with check (is_admin());
drop policy if exists seo_ga4_summary_admin_rw on public.seo_ga4_summary;
create policy seo_ga4_summary_admin_rw on public.seo_ga4_summary for all to authenticated
  using (is_admin()) with check (is_admin());
drop policy if exists seo_ga4_breakdown_admin_rw on public.seo_ga4_breakdown;
create policy seo_ga4_breakdown_admin_rw on public.seo_ga4_breakdown for all to authenticated
  using (is_admin()) with check (is_admin());
