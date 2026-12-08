-- ============================================================================
-- Team access, part 2: what a seat can read and change for Tasks, Projects
-- and Outreach. Idempotent. Runs after 20261208100100_team_access.sql.
--
-- Each table below had a "<table>_deny_sales" RESTRICTIVE policy that shut
-- every seat out. It is replaced by one that still shuts seats out, except
-- for exactly the rows this file grants. A permissive policy then grants
-- those rows. Owner, admin and employee are untouched (not is_sales()).
--
--   engagement_tasks   tasks assigned to or raised by them (Tasks switch),
--                      plus tasks on projects in their products (Projects
--                      switch). Changing anything needs Tasks on Edit.
--   projects, phases,  projects in their products (Projects switch), read
--   milestones         only.
--   outreach_campaigns campaigns on projects in their products (Outreach
--   + steps            switch), read only for now.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Tasks are engagement_tasks (the live task board). A seat sees a task when
-- it is assigned to or raised by them (Tasks switch), or sits on a project in
-- their products (Projects switch).
create or replace function public.seat_task_visible(p_assignee uuid, p_reporter uuid, p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (public.current_person_id() is not null
          and public.current_person_id() in (p_assignee, p_reporter)
          and public.seat_can(array['tasks'], 'view'))
      or (p_project is not null and public.project_in_seat_scope(p_project) and public.seat_can(array['projects'], 'view'))
$$;

create or replace function public.seat_campaign_visible(p_project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_project is not null and public.project_in_seat_scope(p_project) and public.seat_can(array['outreach'], 'view')
$$;

create or replace function public.campaign_project(p_campaign uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select project_id from public.outreach_campaigns where id = p_campaign
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array['seat_task_visible(uuid, uuid, uuid)', 'seat_campaign_visible(uuid)', 'campaign_project(uuid)']
  loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated, service_role', fn);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Tasks (engagement_tasks)
-- The existing permissive policies already let a person read and update
-- tasks assigned to or raised by them, and raise tasks as reporter. The
-- restrictive ceiling below limits a seat to what its switches allow; the
-- extra permissive select adds project tasks in its products.
-- ---------------------------------------------------------------------------
drop policy if exists engagement_tasks_deny_sales on public.engagement_tasks;
create policy engagement_tasks_deny_sales on public.engagement_tasks as restrictive for all to authenticated
  using (not public.is_sales() or public.seat_task_visible(assignee_person_id, reporter_person_id, project_id))
  with check (
    not public.is_sales()
    or (public.seat_can(array['tasks'], 'edit')
        and public.seat_task_visible(assignee_person_id, reporter_person_id, project_id))
  );

drop policy if exists engagement_tasks_seat_select on public.engagement_tasks;
create policy engagement_tasks_seat_select on public.engagement_tasks for select to authenticated
  using (public.is_sales() and public.seat_task_visible(assignee_person_id, reporter_person_id, project_id));

drop policy if exists engagement_tasks_seat_update on public.engagement_tasks;
create policy engagement_tasks_seat_update on public.engagement_tasks for update to authenticated
  using (public.is_sales() and public.seat_can(array['tasks'], 'edit') and public.seat_task_visible(assignee_person_id, reporter_person_id, project_id))
  with check (public.is_sales() and public.seat_can(array['tasks'], 'edit') and public.seat_task_visible(assignee_person_id, reporter_person_id, project_id));

-- A seat may move a task through its statuses and edit its text, but never
-- re-home it or touch what the client sees.
create or replace function public.engagement_tasks_seat_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_sales() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.client_visible then
      raise exception 'Only Rob can share a task with a client' using errcode = '42501';
    end if;
    if new.project_id is not null and not public.project_in_seat_scope(new.project_id) then
      raise exception 'That project is outside your products' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.engagement_id is distinct from old.engagement_id
     or new.project_id is distinct from old.project_id
     or new.client_visible is distinct from old.client_visible
     or new.client_description is distinct from old.client_description
     or new.reporter_person_id is distinct from old.reporter_person_id
     or (new.assignee_person_id is distinct from old.assignee_person_id
         and new.assignee_person_id is distinct from public.current_person_id())
  then
    raise exception 'You can change the status and details of a task, not where it sits or who owns it' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists engagement_tasks_seat_guard on public.engagement_tasks;
create trigger engagement_tasks_seat_guard before insert or update on public.engagement_tasks
  for each row execute function public.engagement_tasks_seat_guard();

-- ---------------------------------------------------------------------------
-- Projects, phases, milestones: read only
-- ---------------------------------------------------------------------------
drop policy if exists projects_deny_sales on public.projects;
create policy projects_deny_sales on public.projects as restrictive for all to authenticated
  using (not public.is_sales() or (public.project_in_seat_scope(id) and public.seat_can(array['projects', 'tasks', 'outreach'], 'view')))
  with check (not public.is_sales());
drop policy if exists projects_seat_select on public.projects;
create policy projects_seat_select on public.projects for select to authenticated
  using (public.is_sales() and public.project_in_seat_scope(id) and public.seat_can(array['projects', 'tasks', 'outreach'], 'view'));

drop policy if exists project_phases_deny_sales on public.project_phases;
create policy project_phases_deny_sales on public.project_phases as restrictive for all to authenticated
  using (not public.is_sales() or (public.project_in_seat_scope(project_id) and public.seat_can(array['projects'], 'view')))
  with check (not public.is_sales());
drop policy if exists project_phases_seat_select on public.project_phases;
create policy project_phases_seat_select on public.project_phases for select to authenticated
  using (public.is_sales() and public.project_in_seat_scope(project_id) and public.seat_can(array['projects'], 'view'));

drop policy if exists project_milestones_deny_sales on public.project_milestones;
create policy project_milestones_deny_sales on public.project_milestones as restrictive for all to authenticated
  using (not public.is_sales() or (public.project_in_seat_scope(project_id) and public.seat_can(array['projects'], 'view')))
  with check (not public.is_sales());
drop policy if exists project_milestones_seat_select on public.project_milestones;
create policy project_milestones_seat_select on public.project_milestones for select to authenticated
  using (public.is_sales() and public.project_in_seat_scope(project_id) and public.seat_can(array['projects'], 'view'));

-- ---------------------------------------------------------------------------
-- Outreach campaigns and their steps: read only
-- ---------------------------------------------------------------------------
drop policy if exists outreach_campaigns_deny_sales on public.outreach_campaigns;
create policy outreach_campaigns_deny_sales on public.outreach_campaigns as restrictive for all to authenticated
  using (not public.is_sales() or public.seat_campaign_visible(project_id))
  with check (not public.is_sales());
drop policy if exists outreach_campaigns_seat_select on public.outreach_campaigns;
create policy outreach_campaigns_seat_select on public.outreach_campaigns for select to authenticated
  using (public.is_sales() and public.seat_campaign_visible(project_id));

drop policy if exists outreach_campaign_steps_deny_sales on public.outreach_campaign_steps;
create policy outreach_campaign_steps_deny_sales on public.outreach_campaign_steps as restrictive for all to authenticated
  using (not public.is_sales() or public.seat_campaign_visible(public.campaign_project(campaign_id)))
  with check (not public.is_sales());
drop policy if exists outreach_campaign_steps_seat_select on public.outreach_campaign_steps;
create policy outreach_campaign_steps_seat_select on public.outreach_campaign_steps for select to authenticated
  using (public.is_sales() and public.seat_campaign_visible(public.campaign_project(campaign_id)));

-- ---------------------------------------------------------------------------
-- People: a seat may read its own people row (its name on tasks). The
-- restrictive deny already on people stays, but allows the own row.
-- ---------------------------------------------------------------------------
drop policy if exists people_deny_sales on public.people;
create policy people_deny_sales on public.people as restrictive for all to authenticated
  using (not public.is_sales() or auth_user_id = auth.uid())
  with check (not public.is_sales());

-- Existing seats get a people row so tasks can be assigned to them.
-- A people row that already has their email is linked rather than duplicated.
update public.people pe set auth_user_id = p.id
from public.profiles p
join auth.users u on u.id = p.id
where p.role in ('sales', 'team') and p.person_id is null
  and pe.auth_user_id is null and lower(pe.email) = lower(u.email)
  and not exists (select 1 from public.people x where x.auth_user_id = p.id);

insert into public.people (full_name, email, auth_user_id, is_active)
select coalesce(p.display_name, u.email), u.email, p.id, true
from public.profiles p
join auth.users u on u.id = p.id
where p.role in ('sales', 'team') and p.person_id is null
  and not exists (select 1 from public.people pe where pe.auth_user_id = p.id)
  and not exists (select 1 from public.people pe where lower(pe.email) = lower(u.email));

update public.profiles p set person_id = pe.id
from public.people pe
where pe.auth_user_id = p.id and p.person_id is null and p.role in ('sales', 'team');
