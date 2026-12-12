import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { jsonError } from '@/lib/cowork-api'
import { finishRecording } from '@/lib/recorder/recordings'

// A long call's write-up can take a minute or two.
export const maxDuration = 300

// POST /api/recordings/:id/finish { ended_at? }: write the call up and file it
// in Meetings. Safe to call again after a failure.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  try {
    const { id } = await params
    const body = (await request.json().catch(() => ({}))) as { ended_at?: unknown }
    const result = await finishRecording(id, body?.ended_at)
    return NextResponse.json({
      ...result,
      url: result.meetingId ? `/crm/meetings/${result.meetingId}` : null,
    })
  } catch (error) {
    return jsonError(error, 'Could not write up the call')
  }
}
