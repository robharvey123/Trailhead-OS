-- ============================================================================
-- Day planner (phase 1).
--
-- A plan is one person's time-blocked day: calendar events fixed in place, a
-- protected sales block, client blocks sized to retainer pace, then tasks by
-- urgency. The engine lives in lib/planner/engine.ts; these tables only store
-- what it produced and what you changed (moves lock a block, ticks mark it done).
--
--   day_plans         one row per person per day: warnings, overflow, totals
--   day_plan_blocks   the blocks on that day's timeline
--   planner_settings  working hours, lunch, sales block and defaults per person
--   engagement_tasks.estimate_minutes   how long a task takes (null = default
--                                       by priority, set in Settings > Planner)
--
-- Every row belongs to one user and only that user can see or change it.
-- Idempotent: safe to re-run. Run in the Supabase SQL editor.
-- ============================================================================

alter table public.engagement_tasks
  add column if not exists estimate_minutes integer;

do $$ begin
  alter table public.engagement_tasks
    add constraint engagement_tasks_estimate_minutes_check
    check (estimate_minutes is null or (estimate_minutes > 0 and estimate_minutes <= 960));
exception when duplicate_object then null; end $$;

create table if not exists public.planner_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.day_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_date date not null,
  generated_at timestamptz not null default now(),
  warnings jsonb not null default '[]'::jsonb,
  overflow jsonb not null default '[]'::jsonb,
  stats jsonb not null default '{}'::jsonb,
  -- Calendar events the plan was built from ("id|start|end"), so the page can
  -- tell you when the calendar has moved since.
  event_signature text,
  unique (user_id, plan_date)
);

create table if not exists public.day_plan_blocks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.day_plans(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  start_at timestamptz not null,
  end_at timestamptz not null,
  kind text not null check (kind in ('event', 'prep', 'sales', 'client', 'task', 'admin', 'follow_up', 'lunch')),
  title text not null,
  detail text,
  -- What sits inside a sales/client/admin block: [{type, id, title, minutes, href}]
  items jsonb not null default '[]'::jsonb,
  task_id uuid references public.engagement_tasks(id) on delete set null,
  event_id uuid references public.calendar_events(id) on delete set null,
  engagement_id uuid references public.engagements(id) on delete set null,
  locked boolean not null default false,
  status text not null default 'planned' check (status in ('planned', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at)
);

create index if not exists day_plan_blocks_plan_idx on public.day_plan_blocks (plan_id, start_at);
create index if not exists day_plan_blocks_task_idx on public.day_plan_blocks (task_id) where task_id is not null;

alter table public.planner_settings enable row level security;
alter table public.day_plans enable row level security;
alter table public.day_plan_blocks enable row level security;

drop policy if exists "own planner settings" on public.planner_settings;
create policy "own planner settings" on public.planner_settings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own day plans" on public.day_plans;
create policy "own day plans" on public.day_plans
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own day plan blocks" on public.day_plan_blocks;
create policy "own day plan blocks" on public.day_plan_blocks
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop trigger if exists day_plan_blocks_updated_at on public.day_plan_blocks;
create trigger day_plan_blocks_updated_at
  before update on public.day_plan_blocks
  for each row execute function update_workspace_updated_at();
