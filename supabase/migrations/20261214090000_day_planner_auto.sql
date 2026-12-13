-- Day planner phase 2: morning plan, calendar replans, end-of-day wrap-up.
-- Safe to run more than once.

alter table public.day_plans
  add column if not exists morning_sent_at timestamptz,
  add column if not exists wrap_sent_at timestamptz,
  add column if not exists auto_replans int not null default 0;

alter table public.day_plan_blocks
  add column if not exists time_entry_id uuid references public.time_entries(id) on delete set null;

create index if not exists day_plan_blocks_time_entry_idx on public.day_plan_blocks (time_entry_id) where time_entry_id is not null;
