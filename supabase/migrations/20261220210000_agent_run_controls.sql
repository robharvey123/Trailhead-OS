-- ============================================================================
-- Agent run controls: Pause all agents, and Queue a run.
--
--   * agent_controls: a single-row global kill switch. Any approver (UI) or the
--     Cowork API / MCP (service role) may pause. Only a signed-in person may
--     resume: the guard trigger refuses the service role and the SQL editor.
--   * agent_run_requests: "please run now" requests. A person (approver) queues
--     one in the UI, or Claude queues one through the API. The agent's
--     scheduled task claims it at its next check with
--     agent_start_run_from_request, which checks the pause state, claims the
--     request and creates the run in one transaction.
--   * While paused, the database itself refuses new agent_runs and
--     agent_actions rows, so a missed check in the app still fails closed.
--
-- Append only: no delete policies. Requests end cancelled, expired or
-- completed. Members read with public.is_employee(), as the other agent
-- tables do.
--
-- Hosted Supabase. Paste into the SQL editor (or supabase db push --linked).
-- Safe to run twice.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Global pause: a single-row table
-- ---------------------------------------------------------------------------
create table if not exists public.agent_controls (
  id boolean primary key default true check (id),
  all_paused boolean not null default false,
  paused_at timestamptz,
  paused_by uuid references auth.users(id),
  paused_via text check (paused_via in ('ui','api')),
  reason text check (char_length(reason) <= 500),
  resumed_at timestamptz,
  resumed_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  constraint agent_controls_paused_has_time check (not all_paused or paused_at is not null)
);
insert into public.agent_controls (id) values (true) on conflict (id) do nothing;

alter table public.agent_controls enable row level security;
drop policy if exists agent_controls_select on public.agent_controls;
create policy agent_controls_select on public.agent_controls
  for select to authenticated using (public.is_employee());
drop policy if exists agent_controls_update on public.agent_controls;
create policy agent_controls_update on public.agent_controls
  for update to authenticated
  using (public.is_employee() and exists (select 1 from public.agent_approvers p where p.user_id = auth.uid()))
  with check (public.is_employee() and exists (select 1 from public.agent_approvers p where p.user_id = auth.uid()));
-- No insert or delete policies: the one row exists and stays.

-- Only a signed-in human can resume. The service role (Cowork API, MCP) can
-- pause, never resume. auth.role() is null in the SQL editor, so the editor
-- cannot resume by accident either.
create or replace function public.agent_controls_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.all_paused and not new.all_paused and auth.role() is distinct from 'authenticated' then
    raise exception 'agent_controls: resuming is human-only';
  end if;
  if auth.role() = 'authenticated' then
    if new.all_paused and not old.all_paused
       and (new.paused_by is distinct from auth.uid() or new.paused_via is distinct from 'ui') then
      raise exception 'agent_controls: a person pauses as themselves, via the UI';
    end if;
    if old.all_paused and not new.all_paused and new.resumed_by is distinct from auth.uid() then
      raise exception 'agent_controls: a person resumes as themselves';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists agent_controls_guard on public.agent_controls;
create trigger agent_controls_guard before update on public.agent_controls
for each row execute function public.agent_controls_guard();

-- ---------------------------------------------------------------------------
-- 2. Run requests
-- ---------------------------------------------------------------------------
create table if not exists public.agent_run_requests (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id),
  requested_by uuid references auth.users(id),
  requested_via text not null check (requested_via in ('ui','api')),
  note text check (char_length(note) <= 500),
  status text not null default 'queued'
    check (status in ('queued','claimed','completed','cancelled','expired')),
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '48 hours'),
  claimed_at timestamptz,
  claimed_run_id uuid references public.agent_runs(id),
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id),
  constraint run_req_ui_has_user check (requested_via <> 'ui' or requested_by is not null),
  constraint run_req_claimed_has_run check (status not in ('claimed','completed') or claimed_run_id is not null)
);
create unique index if not exists agent_run_requests_one_queued
  on public.agent_run_requests (agent_id) where status = 'queued';
create index if not exists agent_run_requests_status on public.agent_run_requests (status, requested_at);
create index if not exists agent_run_requests_run on public.agent_run_requests (claimed_run_id);
create index if not exists agent_run_requests_agent on public.agent_run_requests (agent_id, requested_at desc);

alter table public.agent_run_requests enable row level security;
drop policy if exists agent_run_requests_select on public.agent_run_requests;
create policy agent_run_requests_select on public.agent_run_requests
  for select to authenticated using (public.is_employee());
drop policy if exists agent_run_requests_insert on public.agent_run_requests;
create policy agent_run_requests_insert on public.agent_run_requests
  for insert to authenticated
  with check (
    requested_via = 'ui' and requested_by = auth.uid() and status = 'queued'
    and claimed_run_id is null and claimed_at is null
    and completed_at is null and cancelled_at is null and cancelled_by is null
    and exists (select 1 from public.agent_approvers p
                where p.agent_id = agent_run_requests.agent_id and p.user_id = auth.uid())
  );
drop policy if exists agent_run_requests_cancel on public.agent_run_requests;
create policy agent_run_requests_cancel on public.agent_run_requests
  for update to authenticated
  using (status = 'queued' and exists (select 1 from public.agent_approvers p
         where p.agent_id = agent_run_requests.agent_id and p.user_id = auth.uid()))
  with check (status = 'cancelled' and cancelled_by = auth.uid());
-- No delete policy. API inserts and claims go through the service role.

create or replace function public.agent_run_requests_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.agent_id is distinct from old.agent_id
     or new.requested_by is distinct from old.requested_by
     or new.requested_via is distinct from old.requested_via
     or new.note is distinct from old.note
     or new.requested_at is distinct from old.requested_at
     or new.expires_at is distinct from old.expires_at then
    raise exception 'agent_run_requests: immutable columns changed';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'queued' and new.status in ('claimed','cancelled','expired'))
    or (old.status = 'claimed' and new.status = 'completed')) then
    raise exception 'agent_run_requests: invalid status transition % to %', old.status, new.status;
  end if;
  if new.status is not distinct from old.status and (
       new.claimed_at is distinct from old.claimed_at
    or new.claimed_run_id is distinct from old.claimed_run_id
    or new.completed_at is distinct from old.completed_at
    or new.cancelled_at is distinct from old.cancelled_at
    or new.cancelled_by is distinct from old.cancelled_by) then
    raise exception 'agent_run_requests: status fields change only with a status change';
  end if;
  if auth.role() = 'authenticated' and new.status is distinct from old.status
     and new.status <> 'cancelled' then
    raise exception 'agent_run_requests: humans may only cancel';
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_at := now();
  end if;
  return new;
end $$;

drop trigger if exists agent_run_requests_guard on public.agent_run_requests;
create trigger agent_run_requests_guard before update on public.agent_run_requests
for each row execute function public.agent_run_requests_guard();

-- ---------------------------------------------------------------------------
-- 3. Database-level pause: no new runs or actions while all agents are paused.
--    Finishing runs, recording metrics and marking actions executed still work.
-- ---------------------------------------------------------------------------
create or replace function public.agent_global_pause_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.agent_controls c where c.id and c.all_paused) then
    raise exception 'agents_paused_globally';
  end if;
  return new;
end $$;

drop trigger if exists agent_runs_global_pause on public.agent_runs;
create trigger agent_runs_global_pause before insert on public.agent_runs
for each row execute function public.agent_global_pause_guard();
drop trigger if exists agent_actions_global_pause on public.agent_actions;
create trigger agent_actions_global_pause before insert on public.agent_actions
for each row execute function public.agent_global_pause_guard();

-- ---------------------------------------------------------------------------
-- 4. Atomic claim: check pause state, claim the request and create the run in
--    one transaction. Service role only.
-- ---------------------------------------------------------------------------
create or replace function public.agent_start_run_from_request(
  p_request_id uuid,
  p_summary text default null,
  p_metadata jsonb default '{}'::jsonb
) returns public.agent_runs
language plpgsql security definer set search_path = public as $$
declare
  ctl public.agent_controls;
  req public.agent_run_requests;
  agt public.agents;
  new_run public.agent_runs;
begin
  select * into ctl from public.agent_controls where id;
  if ctl.all_paused then raise exception 'agents_paused_globally'; end if;

  select * into req from public.agent_run_requests where id = p_request_id for update;
  if not found then raise exception 'request_not_found'; end if;
  if req.status <> 'queued' or req.expires_at <= now() then raise exception 'request_not_available'; end if;

  select * into agt from public.agents where id = req.agent_id;
  if agt.status = 'paused' then raise exception 'agent_paused'; end if;
  if agt.status = 'retired' then raise exception 'agent_retired'; end if;

  insert into public.agent_runs (agent_id, trigger, status, summary, metadata)
  values (req.agent_id, 'manual', 'running', p_summary,
          coalesce(p_metadata, '{}'::jsonb)
          || jsonb_build_object('request_id', req.id, 'request_note', req.note))
  returning * into new_run;

  update public.agent_run_requests
     set status = 'claimed', claimed_at = now(), claimed_run_id = new_run.id
   where id = req.id;

  return new_run;
end $$;
revoke all on function public.agent_start_run_from_request(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.agent_start_run_from_request(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Finishing a run completes its request.
-- ---------------------------------------------------------------------------
create or replace function public.agent_runs_complete_request() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status in ('succeeded','failed','cancelled') and old.status is distinct from new.status then
    update public.agent_run_requests
       set status = 'completed', completed_at = now()
     where claimed_run_id = new.id and status = 'claimed';
  end if;
  return new;
end $$;

drop trigger if exists agent_runs_complete_request on public.agent_runs;
create trigger agent_runs_complete_request after update on public.agent_runs
for each row execute function public.agent_runs_complete_request();

-- ---------------------------------------------------------------------------
-- 6. agent_overview: the live definition with three columns appended.
-- ---------------------------------------------------------------------------
create or replace view public.agent_overview with (security_invoker = true) as
select a.id as agent_id, a.slug, a.name, a.department, a.product, a.status, a.permission_level,
  max(r.started_at) as last_run_at,
  count(r.id) filter (where r.started_at > now() - interval '7 days') as runs_7d,
  count(r.id) filter (where r.started_at > now() - interval '7 days' and r.status = 'failed') as failed_7d,
  coalesce(sum(r.cost_gbp) filter (where r.started_at > now() - interval '7 days'), 0) as cost_gbp_7d,
  (select count(*) from public.agent_actions x
     where x.agent_id = a.id and x.approval_status = 'pending') as pending_approvals,
  (select q.id from public.agent_run_requests q
     where q.agent_id = a.id and q.status = 'queued' and q.expires_at > now()) as queued_request_id,
  (select q.requested_at from public.agent_run_requests q
     where q.agent_id = a.id and q.status = 'queued' and q.expires_at > now()) as queued_request_at,
  (select q.note from public.agent_run_requests q
     where q.agent_id = a.id and q.status = 'queued' and q.expires_at > now()) as queued_request_note
from public.agents a
left join public.agent_runs r on r.agent_id = a.id
group by a.id;
