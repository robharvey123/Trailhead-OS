-- Build page (/build): stack controls for the owner.
--
-- cron_runs.paused_at   pause a scheduled job without a redeploy. The cron
--                       wrapper (lib/monitoring/cron.ts) skips a paused job
--                       and the health check stops flagging it as late.
-- stack_services        the running-costs register: every service the OS runs
--                       on, its plan and what it costs a month.
-- build_actions         audit log of every control pressed on the Build page
--                       (redeploy, rollback, promote, pause, run now).
--
-- Writes go through the service role in server actions, after an owner check
-- in code. Owner and admin can read. Idempotent: safe to run twice.

alter table public.cron_runs add column if not exists paused_at timestamptz;
alter table public.cron_runs add column if not exists paused_note text;

create table if not exists public.stack_services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'Other',
  plan text,
  monthly_cost numeric(10, 2),
  currency text not null default 'GBP' check (currency in ('GBP', 'USD', 'EUR')),
  billing_url text,
  renews_on date,
  notes text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.build_actions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  action text not null,
  target text,
  ok boolean not null,
  message text,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists idx_build_actions_created on public.build_actions (created_at desc);

alter table public.stack_services enable row level security;
alter table public.build_actions enable row level security;

drop policy if exists "admin read stack_services" on public.stack_services;
create policy "admin read stack_services" on public.stack_services for select using (is_admin());
drop policy if exists "admin read build_actions" on public.build_actions;
create policy "admin read build_actions" on public.build_actions for select using (is_admin());

-- Seed the services the OS runs on. Costs are left blank for Rob to fill in,
-- apart from Supabase Pro, which is a known fixed price.
insert into public.stack_services (name, category, plan, monthly_cost, currency, billing_url, sort_order)
select v.name, v.category, v.plan, v.monthly_cost, v.currency, v.billing_url, v.sort_order
from (values
  ('Vercel',           'Hosting',   null,  null::numeric, 'USD', 'https://vercel.com/trailhead-holdings/~/settings/billing', 1),
  ('Supabase',         'Database',  'Pro', 25::numeric,   'USD', 'https://supabase.com/dashboard/org/_/billing', 2),
  ('GitHub',           'Code',      null,  null::numeric, 'USD', 'https://github.com/settings/billing', 3),
  ('Resend',           'Email',     null,  null::numeric, 'USD', 'https://resend.com/settings/billing', 4),
  ('Anthropic API',    'AI',        null,  null::numeric, 'USD', 'https://console.anthropic.com/settings/billing', 5),
  ('Google Workspace', 'Workspace', null,  null::numeric, 'GBP', 'https://admin.google.com/ac/billing', 6),
  ('Daily',            'Calls',     null,  null::numeric, 'USD', 'https://dashboard.daily.co/billing', 7),
  ('People Data Labs', 'Data',      null,  null::numeric, 'USD', 'https://dashboard.peopledatalabs.com', 8),
  ('Domains',          'Domains',   null,  null::numeric, 'GBP', null, 9)
) as v(name, category, plan, monthly_cost, currency, billing_url, sort_order)
where not exists (select 1 from public.stack_services s where s.name = v.name);
