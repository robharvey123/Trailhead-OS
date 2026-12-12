import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { jsonError } from '@/lib/cowork-api'
import { callLink, inPromptWindow, PROMPT_AFTER_MS, PROMPT_BEFORE_MS, type UpcomingCall } from '@/lib/recorder/upcoming'
import { transcriptionConfigured } from '@/lib/recorder/transcribe'

// GET /api/recordings/upcoming: calendar calls starting now, for the prompt.
export async function GET() {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  try {
    const now = Date.now()
    const { data, error } = await auth.supabase
      .from('calendar_events')
      .select('id, title, start_at, end_at, all_day, location, description, meet_link')
      .eq('all_day', false)
      .gte('start_at', new Date(now - PROMPT_AFTER_MS).toISOString())
      .lte('start_at', new Date(now + PROMPT_BEFORE_MS).toISOString())
      .order('start_at', { ascending: true })
      .limit(10)
    if (error) throw new Error(error.message)

    const events = (data ?? []).filter((e) => inPromptWindow(e.start_at as string, now))
    const rooms = new Map<string, string>()
    if (events.length) {
      const { data: roomRows } = await auth.supabase
        .from('call_rooms')
        .select('id, calendar_event_id')
        .in('calendar_event_id', events.map((e) => e.id))
        .is('ended_at', null)
        .gt('expires_at', new Date(now).toISOString())
      for (const r of roomRows ?? []) rooms.set(r.calendar_event_id as string, r.id as string)
    }

    const calls: UpcomingCall[] = events.map((e) => {
      const roomId = rooms.get(e.id as string) ?? null
      const link = callLink([e.meet_link as string | null, e.location as string | null, e.description as string | null])
      return {
        eventId: e.id as string,
        title: (e.title as string) || 'Call',
        startAt: e.start_at as string,
        endAt: e.end_at as string,
        kind: roomId ? 'daily' : link.kind,
        joinUrl: roomId ? null : link.url,
        callRoomId: roomId,
      }
    })
    return NextResponse.json({ data: calls, transcription: transcriptionConfigured() })
  } catch (error) {
    return jsonError(error, 'Could not load upcoming calls')
  }
}
