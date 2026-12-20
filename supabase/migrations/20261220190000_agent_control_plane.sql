-- ============================================================================
-- Agent control plane
--
-- Every AI agent working for Trailhead gets an identity (agents), a run log
-- (agent_runs), proposed actions behind a human approval gate (agent_actions),
-- and a weekly scorecard (agent_metrics, agent_metric_values).
--
-- Rules enforced here, not just in the API:
--   * Agents never decide their own actions. Only a signed-in approver for that
--     agent can move a pending action to approved or rejected, and decided_by is
--     always their own auth.uid(). The service role (Cowork API, MCP) cannot.
--   * Outbound and money actions are never auto approved.
--   * Append only. No delete policies. Statuses move forward only.
--   * The service role cannot raise an agent's permission level or reactivate a
--     paused or retired agent. That takes a human session.
--
-- Members: public.is_employee() (owner, admin, employee), the same predicate the
-- staff tables use. Seats (sales, team) are deny by default, as elsewhere.
-- Admin only: public.is_admin() for resume and permission changes.
--
-- Hosted Supabase. Paste into the SQL editor (or supabase db push --linked).
-- Safe to run twice.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.agents (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(name) between 1 and 120),
  department text not null check (department in ('prospecting','outreach','finance','build','research')),
  product text check (product in ('trailhead','engineer-os','mvp-cricket','mvp-golf','consulting')),
  workstream text references public.workstreams(slug),
  description text check (description is null or length(description) <= 2000),
  owner_label text not null default 'Rob',
  schedule text check (schedule is null or length(schedule) <= 120), -- cron expression, informational in v1
  permission_level text not null default 'draft'
    check (permission_level in ('read_only','draft','auto_low_risk')),
  status text not null default 'active' check (status in ('active','paused','retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.agents.permission_level is
  'read_only: may log runs and metrics, cannot propose actions. draft: may propose actions, all need human approval. auto_low_risk: low-risk actions auto-approve, outbound and money never do.';

create table if not exists public.agent_approvers (
  agent_id uuid not null references public.agents(id),
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (agent_id, user_id)
);

create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id),
  trigger text not null default 'manual' check (trigger in ('schedule','manual','webhook','chat')),
  status text not null default 'running'
    check (status in ('running','succeeded','failed','needs_approval','cancelled')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  summary text,
  items_processed integer not null default 0 check (items_processed >= 0),
  model text,
  tokens_in bigint not null default 0 check (tokens_in >= 0),
  tokens_out bigint not null default 0 check (tokens_out >= 0),
  cost_gbp numeric(10,4) not null default 0 check (cost_gbp >= 0),
  engagement_id uuid references public.engagements(id),
  idempotency_key text,
  error text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (finished_at is null or finished_at >= started_at)
);
create unique index if not exists agent_runs_idem on public.agent_runs (agent_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists agent_runs_agent_started on public.agent_runs (agent_id, started_at desc);
create index if not exists agent_runs_started on public.agent_runs (started_at desc);
create index if not exists agent_runs_status on public.agent_runs (status) where status in ('running','needs_approval');

create table if not exists public.agent_actions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.agent_runs(id),
  agent_id uuid not null references public.agents(id),
  action_type text not null check (action_type ~ '^[a-z0-9_]{1,64}$'),
  risk text not null check (risk in ('low','outbound','money')),
  title text not null check (length(title) between 1 and 300),
  target_table text,
  target_id uuid,
  payload jsonb not null default '{}'::jsonb,
  edited_payload jsonb,
  dedupe_key text,
  approval_status text not null
    check (approval_status in ('pending','approved','rejected','auto_approved','expired')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 2000),
  executed_at timestamptz,
  execution_result jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  constraint agent_actions_payload_size check (octet_length(payload::text) <= 65536),
  constraint agent_actions_edited_size check (edited_payload is null or octet_length(edited_payload::text) <= 65536),
  constraint agent_actions_no_auto_risky check (not (risk <> 'low' and approval_status = 'auto_approved')),
  constraint agent_actions_decision_has_actor check (approval_status not in ('approved','rejected') or decided_by is not null),
  constraint agent_actions_exec_needs_approval check (executed_at is null or approval_status in ('approved','auto_approved'))
);
create unique index if not exists agent_actions_dedupe on public.agent_actions (agent_id, dedupe_key)
  where dedupe_key is not null;
create index if not exists agent_actions_pending on public.agent_actions (created_at) where approval_status = 'pending';
create index if not exists agent_actions_run on public.agent_actions (run_id);
create index if not exists agent_actions_agent_status on public.agent_actions (agent_id, approval_status);

create table if not exists public.agent_metrics (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id),
  key text not null check (key ~ '^[a-z0-9_]+$'),
  label text not null,
  unit text not null default 'count' check (unit in ('count','percent','gbp','days','hours')),
  higher_is_better boolean not null default true,
  target numeric,
  unique (agent_id, key)
);

create table if not exists public.agent_metric_values (
  id uuid primary key default gen_random_uuid(),
  metric_id uuid not null references public.agent_metrics(id),
  week_start date not null check (extract(isodow from week_start) = 1),
  value numeric not null,
  note text,
  recorded_at timestamptz not null default now(),
  unique (metric_id, week_start)
);

-- ---------------------------------------------------------------------------
-- updated_at on agents: reuse the repo's existing helper
-- ---------------------------------------------------------------------------
drop trigger if exists agents_set_updated_at on public.agents;
create trigger agents_set_updated_at before update on public.agents
for each row execute function public.update_workspace_updated_at();

-- ---------------------------------------------------------------------------
-- Guard: agents. The service role (agent API) may pause, retire or lower the
-- permission level, never the reverse. A non-admin human may only pause.
-- ---------------------------------------------------------------------------
create or replace function public.agents_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  rank_old int := case old.permission_level when 'read_only' then 0 when 'draft' then 1 else 2 end;
  rank_new int := case new.permission_level when 'read_only' then 0 when 'draft' then 1 else 2 end;
begin
  if new.slug is distinct from old.slug or new.created_at is distinct from old.created_at then
    raise exception 'agents: slug and created_at are fixed';
  end if;
  if auth.role() = 'service_role' then
    if rank_new > rank_old then
      raise exception 'agents: permission level can only be raised by a human in Trailhead OS';
    end if;
    if old.status <> 'active' and new.status = 'active' then
      raise exception 'agents: only a human can resume an agent';
    end if;
  elsif auth.role() = 'authenticated' and not public.is_admin() then
    if new.permission_level is distinct from old.permission_level
       or new.status not in ('paused') and new.status is distinct from old.status
       or (new.name, new.department, new.product, new.workstream, new.description, new.owner_label, new.schedule)
          is distinct from
          (old.name, old.department, old.product, old.workstream, old.description, old.owner_label, old.schedule) then
      raise exception 'agents: only an admin can change this. Members may pause.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists agents_guard on public.agents;
create trigger agents_guard before update on public.agents
for each row execute function public.agents_guard();

-- ---------------------------------------------------------------------------
-- Guard: agent_runs. Identity fixed, terminal statuses final, except
-- needs_approval may later finish.
-- ---------------------------------------------------------------------------
create or replace function public.agent_runs_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.agent_id is distinct from old.agent_id
     or new.started_at is distinct from old.started_at
     or new.created_at is distinct from old.created_at
     or new.idempotency_key is distinct from old.idempotency_key then
    raise exception 'agent_runs: immutable columns changed';
  end if;
  if old.status in ('succeeded','failed','cancelled') and (
       new.status is distinct from old.status
    or new.finished_at is distinct from old.finished_at) then
    raise exception 'agent_runs: run already finished';
  end if;
  if old.status = 'needs_approval' and new.status = 'running' then
    raise exception 'agent_runs: status moves forward only';
  end if;
  return new;
end $$;

drop trigger if exists agent_runs_guard on public.agent_runs;
create trigger agent_runs_guard before update on public.agent_runs
for each row execute function public.agent_runs_guard();

-- ---------------------------------------------------------------------------
-- Guard: agent_actions. Immutable proposal, human-only decisions, forward-only
-- status, execution fields from the agent API only. Applies to the service
-- role too (triggers are not bypassed by RLS bypass).
-- ---------------------------------------------------------------------------
create or replace function public.agent_actions_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  a record;
begin
  if tg_op = 'INSERT' then
    select permission_level, status into a from public.agents where id = new.agent_id;
    if not found then raise exception 'agent_actions: unknown agent'; end if;
    if a.status <> 'active' then raise exception 'agent_actions: agent is not active'; end if;
    if a.permission_level = 'read_only' then raise exception 'agent_actions: read_only agents cannot propose actions'; end if;
    if new.approval_status not in ('pending','auto_approved') then
      raise exception 'agent_actions: new actions start pending or auto_approved';
    end if;
    if new.approval_status = 'auto_approved' and not (a.permission_level = 'auto_low_risk' and new.risk = 'low') then
      raise exception 'agent_actions: only low risk actions of auto_low_risk agents auto approve';
    end if;
    if new.decided_by is not null or new.decided_at is not null or new.decision_note is not null
       or new.edited_payload is not null or new.executed_at is not null or new.execution_result is not null then
      raise exception 'agent_actions: decision and execution fields cannot be set on insert';
    end if;
    if not exists (select 1 from public.agent_runs r where r.id = new.run_id and r.agent_id = new.agent_id) then
      raise exception 'agent_actions: run belongs to another agent';
    end if;
    return new;
  end if;

  -- UPDATE
  if new.run_id is distinct from old.run_id
     or new.agent_id is distinct from old.agent_id
     or new.action_type is distinct from old.action_type
     or new.risk is distinct from old.risk
     or new.target_table is distinct from old.target_table
     or new.target_id is distinct from old.target_id
     or new.title is distinct from old.title
     or new.payload is distinct from old.payload
     or new.dedupe_key is distinct from old.dedupe_key
     or new.created_at is distinct from old.created_at
     or new.expires_at is distinct from old.expires_at then
    raise exception 'agent_actions: immutable columns changed';
  end if;
  if old.decided_at is not null and (
       new.approval_status is distinct from old.approval_status
    or new.decided_by is distinct from old.decided_by
    or new.decided_at is distinct from old.decided_at
    or new.decision_note is distinct from old.decision_note
    or new.edited_payload is distinct from old.edited_payload) then
    raise exception 'agent_actions: decision already recorded';
  end if;
  if new.approval_status is distinct from old.approval_status then
    if old.approval_status <> 'pending' then
      raise exception 'agent_actions: status moves forward only';
    end if;
    if new.approval_status in ('approved','rejected') then
      if auth.role() is distinct from 'authenticated' or new.decided_by is distinct from auth.uid() then
        raise exception 'agent_actions: decisions are made by a signed-in approver only';
      end if;
      new.decided_at := now();
    elsif new.approval_status = 'expired' then
      if auth.role() = 'authenticated' then
        raise exception 'agent_actions: expiry is set by the system';
      end if;
      if new.decided_by is not null or new.decision_note is not null or new.edited_payload is not null then
        raise exception 'agent_actions: expiry carries no decision';
      end if;
    else
      raise exception 'agent_actions: invalid status change';
    end if;
  elsif new.decided_by is distinct from old.decided_by
     or new.decided_at is distinct from old.decided_at
     or new.decision_note is distinct from old.decision_note
     or new.edited_payload is distinct from old.edited_payload then
    raise exception 'agent_actions: decision fields change only with a decision';
  end if;
  if auth.role() = 'authenticated' and (
       new.executed_at is distinct from old.executed_at
    or new.execution_result is distinct from old.execution_result) then
    raise exception 'agent_actions: execution fields are written by the agent API only';
  end if;
  if old.executed_at is not null and new.executed_at is distinct from old.executed_at then
    raise exception 'agent_actions: already marked executed';
  end if;
  return new;
end $$;

drop trigger if exists agent_actions_guard on public.agent_actions;
create trigger agent_actions_guard before insert or update on public.agent_actions
for each row execute function public.agent_actions_guard();

-- ---------------------------------------------------------------------------
-- RLS. Reads for members. Writes from the service role, except: humans decide
-- pending actions (approvers only) and members update agents (guarded above).
-- No insert or delete policies for authenticated anywhere.
-- ---------------------------------------------------------------------------
alter table public.agents enable row level security;
alter table public.agent_approvers enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_actions enable row level security;
alter table public.agent_metrics enable row level security;
alter table public.agent_metric_values enable row level security;

drop policy if exists agents_select on public.agents;
create policy agents_select on public.agents for select to authenticated using (public.is_employee());
drop policy if exists agents_update on public.agents;
create policy agents_update on public.agents for update to authenticated
  using (public.is_employee()) with check (public.is_employee());
drop policy if exists agent_approvers_select on public.agent_approvers;
create policy agent_approvers_select on public.agent_approvers for select to authenticated using (public.is_employee());
drop policy if exists agent_runs_select on public.agent_runs;
create policy agent_runs_select on public.agent_runs for select to authenticated using (public.is_employee());
drop policy if exists agent_actions_select on public.agent_actions;
create policy agent_actions_select on public.agent_actions for select to authenticated using (public.is_employee());
drop policy if exists agent_metrics_select on public.agent_metrics;
create policy agent_metrics_select on public.agent_metrics for select to authenticated using (public.is_employee());
drop policy if exists agent_metric_values_select on public.agent_metric_values;
create policy agent_metric_values_select on public.agent_metric_values for select to authenticated using (public.is_employee());

drop policy if exists agent_actions_decide on public.agent_actions;
create policy agent_actions_decide on public.agent_actions for update to authenticated
  using (
    approval_status = 'pending'
    and exists (select 1 from public.agent_approvers p
                where p.agent_id = agent_actions.agent_id and p.user_id = auth.uid())
  )
  with check (
    approval_status in ('approved','rejected') and decided_by = auth.uid()
  );

-- ---------------------------------------------------------------------------
-- Views. security_invoker so the caller's RLS applies.
-- ---------------------------------------------------------------------------
create or replace view public.agent_overview with (security_invoker = true) as
select a.id as agent_id, a.slug, a.name, a.department, a.product, a.status, a.permission_level,
  max(r.started_at) as last_run_at,
  count(r.id) filter (where r.started_at > now() - interval '7 days') as runs_7d,
  count(r.id) filter (where r.started_at > now() - interval '7 days' and r.status = 'failed') as failed_7d,
  coalesce(sum(r.cost_gbp) filter (where r.started_at > now() - interval '7 days'), 0) as cost_gbp_7d,
  (select count(*) from public.agent_actions x
     where x.agent_id = a.id and x.approval_status = 'pending') as pending_approvals
from public.agents a
left join public.agent_runs r on r.agent_id = a.id
group by a.id;

create or replace view public.agent_weekly_runs with (security_invoker = true) as
select agent_id,
  date_trunc('week', started_at at time zone 'Europe/London')::date as week_start,
  count(*) as runs,
  count(*) filter (where status = 'failed') as failed,
  sum(items_processed) as items_processed,
  sum(cost_gbp) as cost_gbp
from public.agent_runs
group by 1, 2;

create or replace view public.agent_cost_monthly with (security_invoker = true) as
select date_trunc('month', started_at at time zone 'Europe/London')::date as month,
  agent_id, count(*) as runs, sum(tokens_in) as tokens_in, sum(tokens_out) as tokens_out,
  sum(cost_gbp) as cost_gbp
from public.agent_runs
group by 1, 2;
