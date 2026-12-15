-- SEO fix queue (Growth). The daily search report writes its recommended
-- fixes here; a scheduled Claude Code task turns open fixes into pull requests
-- on the site's own repo. Nothing merges itself: Rob approves by merging.

alter table public.seo_sites add column if not exists repo text;
comment on column public.seo_sites.repo is 'GitHub owner/repo that serves this site, for fix PRs.';

create table if not exists public.seo_fixes (
  id            uuid primary key default gen_random_uuid(),
  site_id       uuid not null references public.seo_sites(id) on delete cascade,
  report_date   date not null,
  rank          int not null default 1,
  title         text not null,
  detail        text not null,
  evidence      text,
  target        text,
  status        text not null default 'open'
                check (status in ('open', 'building', 'pr_open', 'merged', 'closed', 'skipped', 'needs_rob')),
  note          text,
  pr_url        text,
  pr_number     int,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (site_id, report_date, rank)
);

create index if not exists idx_seo_fixes_site_status on public.seo_fixes(site_id, status, report_date desc);

alter table public.seo_fixes enable row level security;
drop policy if exists seo_fixes_admin_rw on public.seo_fixes;
create policy seo_fixes_admin_rw on public.seo_fixes
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists seo_fixes_updated_at on public.seo_fixes;
create trigger seo_fixes_updated_at before update on public.seo_fixes
  for each row execute function update_workspace_updated_at();
