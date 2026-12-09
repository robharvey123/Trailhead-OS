-- One task table.
--
-- engagement_tasks has been the live task table since June (the /tasks list,
-- the dashboard, the MCP tools). The older `tasks` table was still written by
-- the CRM account page and the AI project planner, so those tasks never showed
-- on /tasks. 77 open tasks were stranded there, 74 of them the MVP Cricket
-- "Before the First Ball" campaign plan.
--
-- This migration:
--   1. gives engagement_tasks the links the old table had: account, contact,
--      project phase, plus legacy_task_id so the copy can run twice safely;
--   2. copies every open old task across (status todo -> backlog, priority
--      medium -> normal, tags -> labels, engagement taken from the project);
--   3. stamps each copied old row with migrated_to so nothing reads it twice.
--
-- The old rows are left in place, not deleted. Idempotent: safe to re-run.
-- Run as one script in the Supabase SQL editor.

alter table public.engagement_tasks
  add column if not exists account_id uuid references public.accounts(id) on delete set null,
  add column if not exists contact_id uuid references public.contacts(id) on delete set null,
  add column if not exists phase_id uuid references public.project_phases(id) on delete set null,
  add column if not exists legacy_task_id uuid;

create unique index if not exists engagement_tasks_legacy_task_id_key
  on public.engagement_tasks (legacy_task_id) where legacy_task_id is not null;
create index if not exists engagement_tasks_account_id_idx
  on public.engagement_tasks (account_id) where account_id is not null;
create index if not exists engagement_tasks_contact_id_idx
  on public.engagement_tasks (contact_id) where contact_id is not null;
create index if not exists engagement_tasks_phase_id_idx
  on public.engagement_tasks (phase_id) where phase_id is not null;

alter table public.tasks
  add column if not exists migrated_to uuid references public.engagement_tasks(id) on delete set null;

-- Copy and stamp in one statement (the SQL editor runs statements on separate
-- connections, so nothing can be carried between them).
with owner_person as (
  select p.id
  from public.people p
  join public.profiles pr on pr.id = p.auth_user_id
  where pr.role = 'owner'
  order by p.created_at
  limit 1
),
copied as (
  insert into public.engagement_tasks (
    title, description, status, priority, due_date, labels, position,
    project_id, engagement_id, account_id, contact_id, phase_id,
    assignee_person_id, reporter_person_id, created_by, created_at, legacy_task_id
  )
  select
    t.title,
    t.description,
    'backlog'::public.engagement_task_status,
    case t.priority when 'medium' then 'normal' when 'urgent' then 'urgent' when 'high' then 'high' when 'low' then 'low' else 'normal' end::public.engagement_task_priority,
    t.due_date,
    coalesce(t.tags, '{}'),
    coalesce(t.order_index, t.sort_order, 0),
    t.project_id,
    pj.engagement_id,
    t.account_id,
    t.contact_id,
    t.phase_id,
    (select pe.id from public.people pe where pe.auth_user_id = t.owner_user_id limit 1),
    (select id from owner_person),
    t.owner_user_id,
    t.created_at,
    t.id
  from public.tasks t
  left join public.projects pj on pj.id = t.project_id
  where t.completed_at is null
    and coalesce(t.status, 'todo') <> 'done'
    and t.migrated_to is null
    and not exists (select 1 from public.engagement_tasks e where e.legacy_task_id = t.id)
  returning id, legacy_task_id
)
update public.tasks t
set migrated_to = c.id
from copied c
where t.id = c.legacy_task_id;

-- Any rows copied by an earlier partial run but not yet stamped.
update public.tasks t
set migrated_to = e.id
from public.engagement_tasks e
where e.legacy_task_id = t.id and t.migrated_to is null;
