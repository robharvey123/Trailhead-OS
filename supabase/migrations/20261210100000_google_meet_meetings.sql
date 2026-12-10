-- ============================================================================
-- Google Meet calls in Meetings
--
-- Every Google Calendar event with a Meet link becomes a meeting once it has
-- ended (source = 'google_meet', source_id = the calendar_events id), and so
-- does an ad hoc Meet call with no calendar event (source_id = the Meet
-- conference record name). Where the call was also recorded in Trailhead Notes
-- or Granola, the Meet links are added to that meeting instead of making a
-- second one.
--
-- The recording, transcript and Gemini notes are fetched from Google for up
-- to three days after the call. artifacts_final stops the polling.
--
-- Seats (Fran, Freddie) also see the Meet calls from their own Google
-- account, as well as meetings in their areas.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table public.meetings
  add column if not exists calendar_event_id uuid references public.calendar_events(id) on delete set null,
  add column if not exists meet_link text,
  add column if not exists conference_record text,
  add column if not exists recording_url text,
  add column if not exists notes_doc_url text,
  add column if not exists transcript_doc_url text,
  add column if not exists artifacts_checked_at timestamptz,
  add column if not exists artifacts_final boolean not null default false;

alter table public.meetings drop constraint if exists meetings_source_check;
alter table public.meetings add constraint meetings_source_check
  check (source in ('granola', 'trailhead_notes', 'google_meet', 'trailhead_call'));

-- One meeting per calendar event and per Meet conference.
create unique index if not exists meetings_calendar_event_key
  on public.meetings (calendar_event_id) where calendar_event_id is not null;
create unique index if not exists meetings_conference_record_key
  on public.meetings (conference_record) where conference_record is not null;
create index if not exists idx_meetings_meet_pending
  on public.meetings (meeting_date) where meet_link is not null and artifacts_final = false;

comment on column public.meetings.source is 'granola, trailhead_notes, google_meet or trailhead_call';
comment on column public.meetings.calendar_event_id is 'The calendar event this meeting happened in, when known.';
comment on column public.meetings.conference_record is 'Google Meet conference record (conferenceRecords/...).';
comment on column public.meetings.recording_url is 'Meet recording in Google Drive.';
comment on column public.meetings.notes_doc_url is 'Gemini "Take notes for me" Doc.';
comment on column public.meetings.transcript_doc_url is 'Meet transcript Doc.';
comment on column public.meetings.artifacts_final is 'True once Google has nothing more to give (all found, or three days passed).';

-- ---------------------------------------------------------------------------
-- Seat visibility: add "a call from my own Google account".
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
           or (m.source = 'google_meet' and m.recorded_by = auth.uid())
         )
     )
$$;
revoke all on function public.meeting_seat_visible(uuid) from public, anon;
grant execute on function public.meeting_seat_visible(uuid) to authenticated, service_role;
