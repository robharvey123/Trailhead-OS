-- Growth Research: on-demand keyword research and competitor snapshots from
-- DataForSEO Labs. Nothing here runs nightly: every lookup is pressed by Rob,
-- and competitor snapshots run on demand or once a week for sites that have
-- competitors set. Each row records what it cost (USD, as DataForSEO bills).

create table if not exists public.seo_research_lookups (
  id            uuid primary key default gen_random_uuid(),
  site_id       uuid not null references public.seo_sites(id) on delete cascade,
  kind          text not null check (kind in ('keywords', 'competitor_suggest')),
  query         text not null,
  results       jsonb not null default '[]'::jsonb,
  cost_usd      numeric not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists idx_seo_research_lookups_site
  on public.seo_research_lookups (site_id, kind, created_at desc);

create table if not exists public.seo_competitor_snapshots (
  id                 uuid primary key default gen_random_uuid(),
  site_id            uuid not null references public.seo_sites(id) on delete cascade,
  domain             text not null,
  is_own             boolean not null default false,
  taken_at           timestamptz not null default now(),
  organic_keywords   int,
  top3               int,
  top10              int,
  organic_etv        numeric,
  referring_domains  int,
  backlinks          int,
  top_pages          jsonb not null default '[]'::jsonb,
  error              text,
  cost_usd           numeric not null default 0
);
create index if not exists idx_seo_competitor_snapshots_site
  on public.seo_competitor_snapshots (site_id, domain, taken_at desc);

alter table public.seo_research_lookups enable row level security;
alter table public.seo_competitor_snapshots enable row level security;

drop policy if exists seo_research_lookups_admin_rw on public.seo_research_lookups;
create policy seo_research_lookups_admin_rw on public.seo_research_lookups
  for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists seo_competitor_snapshots_admin_rw on public.seo_competitor_snapshots;
create policy seo_competitor_snapshots_admin_rw on public.seo_competitor_snapshots
  for all to authenticated using (is_admin()) with check (is_admin());

-- Where a fix came from: the daily report, keyword research or a competitor gap.
alter table public.seo_fixes add column if not exists source text not null default 'report';
