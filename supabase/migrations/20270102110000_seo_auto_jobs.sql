-- Checks Trailhead OS does by itself (Growth, Your review). A needs_rob fix
-- that carries a job is worked through by the growth-autopilot cron instead of
-- waiting for Rob: is a page in Google yet, how many people search for a
-- phrase, does the live page show a change. Additive: null, the default, means
-- nothing changes for a row. See docs/seo-autopilot.md.
alter table public.seo_fixes add column if not exists auto_job jsonb;
comment on column public.seo_fixes.auto_job is
  'A check Trailhead OS does by itself: {kind: index, paths[]} | {kind: volumes, keywords[]} | {kind: page_shows, pages[{path, expect[]}]}. Progress is kept in the same object. Null when the fix is not a check.';
