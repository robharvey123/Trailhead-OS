-- ============================================================================
-- Trailhead Notes in the OS
--
-- `meetings` was Granola-only. It now holds meetings from any source:
--   source = 'granola'          (hourly cron, keyed by granola_note_id)
--   source = 'trailhead_notes'  (pushed by the Mac app, keyed by source_id)
-- A meeting can be filed on an engagement, a project and an area (product),
-- alongside the existing account and contact links. Action items parsed from
-- the notes live in meeting_actions until they are turned into tasks.
--
-- Team seats (Fran, Freddie) read a meeting only when it is tagged to one of
-- their products or sits on a project in their products. Engagement-only
-- meetings stay owner/employee-only, like engagements themselves.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- meetings: new columns
-- ---------------------------------------------------------------------------
alter table public.meetings alter column granola_note_id drop not null;

alter table public.meetings
  add column if not exists source text not null default 'granola',
  add column if not exists source_id text,
  add column if not exists engagement_id uuid references public.engagements(id) on delete set null,
  add column if not exists project_id uuid references public.projects(id) on delete set null,
  add column if not exists product_slug text references public.team_products(slug) on delete set null,
  add column if not exists duration_seconds integer,
  add column if not exists raw_notes_md text,
  add column if not exists transcript text,
  add column if not exists recorded_by uuid references auth.users(id) on delete set null,
  add column if not exists filed_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'meetings_source_check') then
    alter table public.meetings add constraint meetings_source_check
      check (source in ('granola', 'trailhead_notes'));
  end if;
end $$;

update public.meetings set source_id = granola_note_id
  where source = 'granola' and source_id is null and granola_note_id is not null;

create unique index if not exists meetings_source_source_id_key on public.meetings (source, source_id);
create index if not exists idx_meetings_engagement on public.meetings (engagement_id);
create index if not exists idx_meetings_project on public.meetings (project_id);
create index if not exists idx_meetings_product on public.meetings (product_slug);

comment on column public.meetings.source is 'granola or trailhead_notes';
comment on column public.meetings.source_id is 'The id in the source app (Granola note id, or the Trailhead Notes note id).';
comment on column public.meetings.product_slug is 'Area the meeting belongs to. Seats with that product can read it.';
comment on column public.meetings.transcript is 'Only present when the Mac app was told to include it. Off by default.';
comment on column public.meetings.filed_at is 'Set when someone confirms the links on the meeting page. Null = shows under Needs filing.';

-- ---------------------------------------------------------------------------
-- meeting_actions: action items parsed from the notes
-- ---------------------------------------------------------------------------
create table if not exists public.meeting_actions (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  position int not null default 0,
  text text not null,
  owner_text text,
  due_text text,
  due_date date,
  assignee_person_id uuid references public.people(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'created', 'dismissed')),
  task_id uuid references public.engagement_tasks(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_meeting_actions_meeting on public.meeting_actions (meeting_id, position);
create index if not exists idx_meeting_actions_open on public.meeting_actions (meeting_id) where status = 'open';

drop trigger if exists meeting_actions_updated_at on public.meeting_actions;
create trigger meeting_actions_updated_at
  before update on public.meeting_actions
  for each row execute function update_workspace_updated_at();

-- ---------------------------------------------------------------------------
-- Seat visibility helper
-- ---------------------------------------------------------------------------
create or replace function public.meeting_seat_visible(p_meeting_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_sales()
     and public.seat_can(array['projects', 'tasks', 'contacts', 'call_queue', 'pipeline', 'outreach'], 'view')
     and exists (
       select 1 from public.meetings m
       where m.id = p_meeting_id
         and (
           (m.product_slug is not null and exists (
              select 1 from public.user_products up
              where up.user_id = auth.uid() and up.product_slug = m.product_slug))
           or (m.project_id is not null and public.project_in_seat_scope(m.project_id))
         )
     )
$$;
revoke all on function public.meeting_seat_visible(uuid) from public, anon;
grant execute on function public.meeting_seat_visible(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
-- meetings: replace the blanket seat deny with a read-only ceiling.
drop policy if exists meetings_deny_sales on public.meetings;
create policy meetings_deny_sales on public.meetings as restrictive for all to authenticated
  using (not public.is_sales() or public.meeting_seat_visible(id))
  with check (not public.is_sales());
drop policy if exists meetings_seat_select on public.meetings;
create policy meetings_seat_select on public.meetings for select to authenticated
  using (public.meeting_seat_visible(id));

-- meeting_contacts: seats read the links of meetings they can see (the
-- contacts themselves are still filtered by the contacts policies).
drop policy if exists meeting_contacts_deny_sales on public.meeting_contacts;
create policy meeting_contacts_deny_sales on public.meeting_contacts as restrictive for all to authenticated
  using (not public.is_sales() or public.meeting_seat_visible(meeting_id))
  with check (not public.is_sales());
drop policy if exists meeting_contacts_seat_select on public.meeting_contacts;
create policy meeting_contacts_seat_select on public.meeting_contacts for select to authenticated
  using (public.meeting_seat_visible(meeting_id));

-- meeting_actions: employees read/write; seats read for visible meetings.
alter table public.meeting_actions enable row level security;
drop policy if exists meeting_actions_employee_rw on public.meeting_actions;
create policy meeting_actions_employee_rw on public.meeting_actions for all to authenticated
  using (public.is_employee()) with check (public.is_employee());
drop policy if exists meeting_actions_deny_sales on public.meeting_actions;
create policy meeting_actions_deny_sales on public.meeting_actions as restrictive for all to authenticated
  using (not public.is_sales() or public.meeting_seat_visible(meeting_id))
  with check (not public.is_sales());
drop policy if exists meeting_actions_seat_select on public.meeting_actions;
create policy meeting_actions_seat_select on public.meeting_actions for select to authenticated
  using (public.meeting_seat_visible(meeting_id));

revoke all on public.meeting_actions from anon;
