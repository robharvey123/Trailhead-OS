-- Automatic SEO (Growth). Each site has an on/off switch. While it is on, the
-- growth-autopilot cron builds queued fixes, merges the ones whose tests pass,
-- checks the live page, undoes a change that breaks it, and measures whether
-- each change helped. Off (the default, so every new client site starts off)
-- means nothing happens to that site without Rob pressing a button.
-- Additive: no existing column or row meaning changes.

alter table public.seo_sites
  add column if not exists auto_seo boolean not null default false,
  add column if not exists auto_seo_changed_at timestamptz;
comment on column public.seo_sites.auto_seo is 'Automatic SEO switch: build, merge, check and undo fixes without a press.';

alter table public.seo_fixes
  add column if not exists not_before date,
  add column if not exists build_attempts int not null default 0,
  add column if not exists checks jsonb,
  add column if not exists live_target jsonb,
  add column if not exists content_change jsonb,
  add column if not exists content_undo jsonb,
  add column if not exists hold_reason text,
  add column if not exists held_sha text,
  add column if not exists auto_state text
    check (auto_state in ('merging', 'deploying', 'live', 'reverting', 'reverted')),
  add column if not exists auto_merged boolean not null default false,
  add column if not exists merge_sha text,
  add column if not exists merged_at timestamptz,
  add column if not exists live_check jsonb,
  add column if not exists live_at timestamptz,
  add column if not exists revert_pr_url text,
  add column if not exists outcome text
    check (outcome in ('too_early', 'improved', 'no_change', 'worse', 'no_data')),
  add column if not exists outcome_detail text,
  add column if not exists outcome_at timestamptz,
  add column if not exists outcome_final boolean not null default false,
  add column if not exists follow_up_of uuid references public.seo_fixes(id) on delete set null;

comment on column public.seo_fixes.not_before is 'Automatic SEO leaves this fix alone until this date.';
comment on column public.seo_fixes.checks is 'Written by the fix builder: {sha, typecheck, lint, tests, build, note}, each pass, fail or none.';
comment on column public.seo_fixes.live_target is 'Written by the fix builder: {path, expect[], new_page} for the live page check.';
comment on column public.seo_fixes.content_change is 'A trailheadholdings.uk blog edit: {slug, set{title,excerpt}, replace[{find,with}]}.';
comment on column public.seo_fixes.hold_reason is 'Why automatic SEO left this for Rob. Null when nothing is held.';

alter table public.seo_fixes drop constraint if exists seo_fixes_status_check;
alter table public.seo_fixes add constraint seo_fixes_status_check
  check (status in ('open', 'building', 'pr_open', 'merged', 'closed', 'skipped', 'needs_rob', 'reverted'));

create index if not exists idx_seo_fixes_follow_up on public.seo_fixes(follow_up_of) where follow_up_of is not null;

-- Everything automatic SEO does, for the weekly email and the record.
create table if not exists public.seo_auto_events (
  id          uuid primary key default gen_random_uuid(),
  site_id     uuid references public.seo_sites(id) on delete cascade,
  fix_id      uuid references public.seo_fixes(id) on delete set null,
  kind        text not null,
  detail      text,
  dedupe_key  text unique,
  created_at  timestamptz not null default now()
);
create index if not exists idx_seo_auto_events_created on public.seo_auto_events(created_at desc);
create index if not exists idx_seo_auto_events_site on public.seo_auto_events(site_id);
create index if not exists idx_seo_auto_events_fix on public.seo_auto_events(fix_id);

alter table public.seo_auto_events enable row level security;
drop policy if exists seo_auto_events_admin_rw on public.seo_auto_events;
create policy seo_auto_events_admin_rw on public.seo_auto_events
  for all to authenticated using (is_admin()) with check (is_admin());

-- The weekly review and the plan Rob signs off. Claude writes a row each Monday
-- as proposed; nothing in items is built until he signs it off on /growth/plan.
create table if not exists public.seo_weekly_plans (
  id            uuid primary key default gen_random_uuid(),
  week_start    date not null unique,
  status        text not null default 'proposed' check (status in ('proposed', 'signed_off', 'declined')),
  headline      text not null,
  review        jsonb not null default '[]'::jsonb,
  strategy      jsonb not null default '[]'::jsonb,
  items         jsonb not null default '[]'::jsonb,
  rob_note      text,
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
comment on column public.seo_weekly_plans.review is 'Per site: [{site_id, worked, did_not, numbers}].';
comment on column public.seo_weekly_plans.strategy is 'Per site: [{site_id, focus, why, change}]. Once signed off, the daily report picks fixes that serve it.';
comment on column public.seo_weekly_plans.items is 'Work to queue: [{key, site_id, title, detail, evidence, target, why, not_before, accepted}].';

alter table public.seo_weekly_plans enable row level security;
drop policy if exists seo_weekly_plans_admin_rw on public.seo_weekly_plans;
create policy seo_weekly_plans_admin_rw on public.seo_weekly_plans
  for all to authenticated using (is_admin()) with check (is_admin());
drop trigger if exists seo_weekly_plans_updated_at on public.seo_weekly_plans;
create trigger seo_weekly_plans_updated_at before update on public.seo_weekly_plans
  for each row execute function update_workspace_updated_at();

alter table public.seo_fixes
  add column if not exists plan_id uuid references public.seo_weekly_plans(id) on delete set null;
create index if not exists idx_seo_fixes_plan on public.seo_fixes(plan_id) where plan_id is not null;

-- Backfill without touching updated_at: when earlier fixes went live, and the
-- dates on the guides planned for later.
alter table public.seo_fixes disable trigger seo_fixes_updated_at;
update public.seo_fixes set live_at = updated_at, merged_at = updated_at
  where status = 'merged' and pr_number is not null and live_at is null;
update public.seo_fixes
  set not_before = to_date(substring(note from 'Planned for week of (\d{1,2} [A-Z][a-z]{2} \d{4})'), 'DD Mon YYYY')
  where status = 'open' and note ~ 'Planned for week of \d{1,2} [A-Z][a-z]{2} \d{4}';
alter table public.seo_fixes enable trigger seo_fixes_updated_at;
