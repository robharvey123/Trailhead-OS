-- "Build now" from /growth/fixes: when Rob asked for a fix to be built, and the
-- Claude Code session that was started for it.
alter table public.seo_fixes
  add column if not exists requested_at timestamptz,
  add column if not exists run_url text;
