-- Record the last Search Console sync failure per site so Growth can show it,
-- instead of the nightly cron reporting success while a site silently fails.
alter table public.seo_sites
  add column if not exists last_gsc_error text,
  add column if not exists last_gsc_error_at timestamptz;
