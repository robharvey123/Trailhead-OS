-- ============================================================================
-- Growth: 6-month goals (KPIs) per site
--
-- One row per site and measure. The OS works out the current value live from
-- the Search Console and Google Analytics tables, and compares it with where
-- a straight line from baseline to target says it should be today.
--
--   google_visits       visits from Google search in the last 28 days (Search Console clicks)
--   page_one_searches   searches where the site averages position 10 or better and
--                       was shown at least 10 times in the last 28 days
--   contacts            calls, emails and forms tracked on the site in the last 28 days (GA4)
--
-- Seeds Add Shutters' goals for 18 Dec 2026 to 18 Jun 2027. Safe to run twice.
-- ============================================================================

create table if not exists public.seo_goals (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.seo_sites(id) on delete cascade,
  metric text not null check (metric in ('google_visits', 'page_one_searches', 'contacts')),
  baseline numeric not null default 0,
  target numeric not null,
  start_date date not null default current_date,
  target_date date not null,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (site_id, metric)
);

alter table public.seo_goals enable row level security;
drop policy if exists seo_goals_admin_rw on public.seo_goals;
create policy seo_goals_admin_rw on public.seo_goals for all to authenticated
  using (is_admin()) with check (is_admin());

insert into public.seo_goals (site_id, metric, baseline, target, start_date, target_date, note)
select s.id, g.metric, g.baseline, g.target, date '2026-12-18', date '2027-06-18', g.note
from public.seo_sites s
cross join (values
  ('google_visits', 5, 120, 'Site already shown ~10,000 times a month at average position ~49. Reaching ~15 on the area and product pages at ~1.2% click rate gives ~120 visits.'),
  ('page_one_searches', 1, 25, '16 searches already touch page one; 51 are inside the top 20. Only the brand name is shown 10+ times on page one today.'),
  ('contacts', 7, 15, 'Tracking started 10 Dec; 7 contact actions in the first 8 days may include testing. 15 a month is a steady baseline to beat.')
) as g(metric, baseline, target, note)
where s.domain ilike '%addshutters.co.uk'
on conflict (site_id, metric) do nothing;
