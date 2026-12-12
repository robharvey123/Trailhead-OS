import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { jsonError } from '@/lib/cowork-api'
import { startRecording, unfinishedRecordings } from '@/lib/recorder/recordings'
import { NOT_CONFIGURED_MESSAGE, transcriptionConfigured } from '@/lib/recorder/transcribe'

// POST /api/recordings: start a call recording.
// Body: { title?, mode: daily|tab|system|mic, calendarEventId?, callRoomId?, participants? }
export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  if (!transcriptionConfigured()) {
    return NextResponse.json({ error: NOT_CONFIGURED_MESSAGE }, { status: 503 })
  }
  try {
    const body = await request.json().catch(() => ({}))
    const recording = await startRecording(body ?? {}, auth.user.id)
    return NextResponse.json(recording, { status: 201 })
  } catch (error) {
    return jsonError(error, 'Could not start the recording')
  }
}

// GET /api/recordings: recordings that failed or never finished, for a retry.
export async function GET() {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ data: await unfinishedRecordings() })
  } catch (error) {
    return jsonError(error, 'Could not load recordings')
  }
}
