-- ============================================================================
-- Call recorder in the OS
--
-- The browser records a call (Rob's mic as "me", the call audio as "them") in
-- 30-second pieces. Each piece is transcribed as it arrives, so when the call
-- ends only the write-up is left: the transcript is put together, enhanced and
-- filed into meetings (source trailhead_notes, source_id os-rec-<id>).
--
-- Audio is never stored: only the text of each piece.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

create table if not exists public.meeting_recordings (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Call',
  mode text not null default 'mic' check (mode in ('daily', 'tab', 'system', 'mic')),
  calendar_event_id uuid references public.calendar_events(id) on delete set null,
  call_room_id uuid references public.call_rooms(id) on delete set null,
  -- Who the call is with, when it was started from a contact (a phone call).
  account_id uuid references public.accounts(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  participants jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'recording'
    check (status in ('recording', 'processing', 'filed', 'failed', 'empty')),
  meeting_id uuid references public.meetings(id) on delete set null,
  error text,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_meeting_recordings_open
  on public.meeting_recordings (created_at) where status in ('recording', 'processing');

create table if not exists public.meeting_recording_chunks (
  recording_id uuid not null references public.meeting_recordings(id) on delete cascade,
  stream text not null check (stream in ('me', 'them')),
  seq integer not null check (seq >= 0),
  offset_ms integer not null default 0,
  duration_ms integer not null default 0,
  text text,
  error text,
  created_at timestamptz not null default now(),
  primary key (recording_id, stream, seq)
);

alter table public.meeting_recordings enable row level security;
alter table public.meeting_recording_chunks enable row level security;

drop policy if exists meeting_recordings_employee_rw on public.meeting_recordings;
create policy meeting_recordings_employee_rw on public.meeting_recordings for all to authenticated
  using (public.is_employee()) with check (public.is_employee());
drop policy if exists meeting_recordings_deny_sales on public.meeting_recordings;
create policy meeting_recordings_deny_sales on public.meeting_recordings as restrictive for all to authenticated
  using (not public.is_sales()) with check (not public.is_sales());

drop policy if exists meeting_recording_chunks_employee_rw on public.meeting_recording_chunks;
create policy meeting_recording_chunks_employee_rw on public.meeting_recording_chunks for all to authenticated
  using (public.is_employee()) with check (public.is_employee());
drop policy if exists meeting_recording_chunks_deny_sales on public.meeting_recording_chunks;
create policy meeting_recording_chunks_deny_sales on public.meeting_recording_chunks as restrictive for all to authenticated
  using (not public.is_sales()) with check (not public.is_sales());

revoke all on public.meeting_recordings from anon;
revoke all on public.meeting_recording_chunks from anon;
