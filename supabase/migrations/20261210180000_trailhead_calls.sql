-- ============================================================================
-- Trailhead calls: video calls inside the OS (Daily Prebuilt rooms)
--
-- A call room is a private Daily room. Rob joins inside the OS with an owner
-- token; guests open the room link in a browser and knock to be let in.
-- A room can hang off a calendar event (its link goes in the invite), a
-- contact, an account, an engagement or a project. When the call ends it is
-- written to Meetings (source = 'trailhead_call'), or linked to the Trailhead
-- Notes recording of the same call.
--
-- Run after 20261210100000_google_meet_meetings.sql. Idempotent.
-- ============================================================================

create table if not exists public.call_rooms (
  id uuid primary key default gen_random_uuid(),
  daily_room_name text not null unique,
  url text not null,
  title text not null default 'Call',
  calendar_event_id uuid references public.calendar_events(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  account_id uuid references public.accounts(id) on delete set null,
  engagement_id uuid references public.engagements(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  meeting_id uuid references public.meetings(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_call_rooms_event on public.call_rooms (calendar_event_id);
create index if not exists idx_call_rooms_open on public.call_rooms (created_at) where ended_at is null;

alter table public.calendar_events
  add column if not exists call_room_id uuid references public.call_rooms(id) on delete set null;

-- Meetings can now come from a Trailhead call.
alter table public.meetings drop constraint if exists meetings_source_check;
alter table public.meetings add constraint meetings_source_check
  check (source in ('granola', 'trailhead_notes', 'google_meet', 'trailhead_call'));
comment on column public.meetings.source is 'granola, trailhead_notes, google_meet or trailhead_call';

-- RLS: owner/admin/employee only for now. Seats do not start calls yet.
alter table public.call_rooms enable row level security;
drop policy if exists call_rooms_employee_rw on public.call_rooms;
create policy call_rooms_employee_rw on public.call_rooms for all to authenticated
  using (public.is_employee()) with check (public.is_employee());
drop policy if exists call_rooms_deny_sales on public.call_rooms;
create policy call_rooms_deny_sales on public.call_rooms as restrictive for all to authenticated
  using (not public.is_sales()) with check (not public.is_sales());
revoke all on public.call_rooms from anon;
