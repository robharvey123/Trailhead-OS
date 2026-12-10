import { NextRequest, NextResponse } from 'next/server'
import {
  createCalendarEvent,
  getCalendarEvents,
  type CreateCalendarEventInput,
} from '@/lib/db/calendar-events'
import { pushEventToGoogle } from '@/lib/google/calendar'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCallRoom } from '@/lib/calls/rooms'
import { dailyConfigured } from '@/lib/calls/daily'
import type { TaskWithWorkstream } from '@/lib/types'
import { createClient as createSupabaseClient } from '@/lib/supabase/server'
import { getApiKeyAuth } from '@/lib/api/auth'

type CalendarSupabase = Awaited<ReturnType<typeof createSupabaseClient>>

/**
 * Tasks due in the range, from engagement_tasks (the live task table), shaped
 * as the calendar's TaskWithWorkstream so the calendar UI is unchanged.
 */
async function loadCalendarTasks(supabase: CalendarSupabase, from: string, to: string): Promise<TaskWithWorkstream[]> {
  const { data, error } = await supabase
    .from('engagement_tasks')
    .select('id, title, description, priority, status, due_date, project_id, account_id, contact_id, phase_id, labels, completed_at, created_at, updated_at, project:projects(name)')
    .gte('due_date', from)
    .lte('due_date', to)
    .not('status', 'in', '(done,cancelled)')
  if (error) throw new Error(error.message || 'Failed to load tasks')
  type Row = {
    id: string; title: string; description: string | null; priority: string; status: string; due_date: string | null
    project_id: string | null; account_id: string | null; contact_id: string | null; phase_id: string | null
    labels: string[] | null; completed_at: string | null; created_at: string; updated_at: string
    project: { name: string } | { name: string }[] | null
  }
  return ((data ?? []) as unknown as Row[]).map((r) => {
    const project = Array.isArray(r.project) ? r.project[0] ?? null : r.project
    return {
      id: r.id,
      workstream_id: null,
      column_id: null,
      account_id: r.account_id,
      contact_id: r.contact_id,
      project_id: r.project_id,
      phase_id: r.phase_id,
      parent_task_id: null,
      owner_user_id: null,
      title: r.title,
      description: r.description,
      status: 'todo',
      priority: (r.priority === 'normal' ? 'medium' : r.priority) as TaskWithWorkstream['priority'],
      owner: null,
      start_date: null,
      due_date: r.due_date,
      due_time: null,
      estimated_hours: null,
      actual_hours: null,
      is_master_todo: false,
      tags: r.labels ?? [],
      sort_order: 0,
      order_index: 0,
      custom_fields: {},
      completed_at: r.completed_at,
      created_at: r.created_at,
      updated_at: r.updated_at,
      workstream_slug: null,
      workstream_label: null,
      workstream_colour: null,
      project_name: project?.name ?? null,
      project_title: project?.name ?? null,
      phase_name: null,
    } as unknown as TaskWithWorkstream
  })
}

async function getAuthenticatedSupabase() {
  const apiKeyAuth = await getApiKeyAuth()
  if (apiKeyAuth) {
    return { supabase: apiKeyAuth.supabase, user: apiKeyAuth.user, response: null }
  }

  const supabase = await createSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { supabase, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }

  return { supabase, user, response: null }
}

function parseIsoDateTime(value: unknown, field: string) {
  if (typeof value !== 'string') {
    throw new Error(`${field} must be an ISO datetime string`)
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${field} must be an ISO datetime string`)
  }

  return date.toISOString()
}

function sanitizeOptionalText(value: unknown) {
  if (value === null || value === undefined) {
    return null
  }

  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed || null
}

function sanitizeOptionalId(value: unknown) {
  if (value === null || value === undefined) {
    return null
  }

  return typeof value === 'string' ? value : null
}

function dateKeyFromIso(value: string) {
  return value.slice(0, 10)
}

function endExclusiveToInclusive(value: string) {
  return new Date(new Date(value).getTime() - 1).toISOString()
}

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedSupabase()
  if (auth.response) {
    return auth.response
  }

  const startParam = request.nextUrl.searchParams.get('start')
  const endParam = request.nextUrl.searchParams.get('end')

  if (!startParam || !endParam) {
    return NextResponse.json({ error: 'start and end query params are required' }, { status: 400 })
  }

  try {
    const start = parseIsoDateTime(startParam, 'start')
    const end = endExclusiveToInclusive(parseIsoDateTime(endParam, 'end'))

    const [events, tasks] = await Promise.all([
      getCalendarEvents({ start_at_gte: start, start_at_lte: end }, auth.supabase),
      loadCalendarTasks(auth.supabase, dateKeyFromIso(start), dateKeyFromIso(end)),
    ])

    return NextResponse.json({ events, tasks: tasks.filter((task) => task.due_date !== null) })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load calendar data'
    const status = message.includes('must be an ISO datetime string') ? 400 : 500

    return NextResponse.json(
      { error: message },
      { status }
    )
  }
}

export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedSupabase()
  if (auth.response) {
    return auth.response
  }

  const body = await request.json().catch(() => ({}))
  const title = typeof body.title === 'string' ? body.title.trim() : ''

  if (!title) {
    return NextResponse.json({ error: 'title is required' }, { status: 400 })
  }

  try {
    const start_at = parseIsoDateTime(body.start_at, 'start_at')
    const end_at = parseIsoDateTime(body.end_at, 'end_at')

    if (new Date(end_at).getTime() < new Date(start_at).getTime()) {
      return NextResponse.json({ error: 'end_at must be greater than or equal to start_at' }, { status: 400 })
    }

    const input: CreateCalendarEventInput = {
      title,
      description: sanitizeOptionalText(body.description),
      start_at,
      end_at,
      all_day: body.all_day === true,
      user_id: auth.user.id,
      workstream_id: sanitizeOptionalId(body.workstream_id),
      contact_id: sanitizeOptionalId(body.contact_id),
      project_id: sanitizeOptionalId(body.project_id),
      location: sanitizeOptionalText(body.location),
      colour: sanitizeOptionalText(body.colour),
    }

    const event = await createCalendarEvent(input, auth.supabase)

    // Trailhead video call: the room link becomes the event's location, so the
    // Google invite carries it. A Daily failure must not fail the create.
    if (body.add_call === true && dailyConfigured()) {
      try {
        const room = await createCallRoom(auth.supabase as unknown as SupabaseClient, { calendarEventId: event.id })
        event.location = room.url
        event.call_room_id = room.id
      } catch (callErr) {
        console.error('Calendar: video call room failed', callErr)
      }
    }

    // Google Meet + attendees, pushed to the shared Google Calendar.
    const addMeet = body.add_meet === true
    const attendees: string[] = Array.isArray(body.attendees)
      ? (body.attendees as unknown[])
          .map((a) => (typeof a === 'string' ? a.trim() : ''))
          .filter((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a))
      : []

    const { data: googleTokens } = await auth.supabase.from('google_tokens').select('id').limit(1)
    const googleConnected = !!googleTokens?.length

    let meetLink: string | null = null
    let htmlLink: string | null = null

    if (googleConnected && (addMeet || attendees.length)) {
      // Await so we can surface the Meet link and store it on the row. A Google
      // failure must not fail the create — the local event already exists.
      try {
        const pushed = await pushEventToGoogle(event, { addMeet, attendees })
        meetLink = pushed.meetLink
        htmlLink = pushed.htmlLink
        if (meetLink || htmlLink) {
          await auth.supabase.from('calendar_events').update({ meet_link: meetLink, html_link: htmlLink }).eq('id', event.id)
          event.meet_link = meetLink
          event.html_link = htmlLink
        }
      } catch (pushErr) {
        console.error('Calendar: push to Google failed', pushErr)
      }
    } else if (googleConnected) {
      // Plain event: keep the create snappy, push in the background.
      void pushEventToGoogle(event).catch(() => {})
    }

    return NextResponse.json({ event, meetLink, htmlLink }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create calendar event'
    const status = message.includes('must be an ISO datetime string') ? 400 : 500

    return NextResponse.json({ error: message }, { status })
  }
}
