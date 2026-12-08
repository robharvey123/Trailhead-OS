import { NextRequest } from 'next/server'
import { validateCoworkToken } from '@/lib/cowork-auth'
import { jsonError, parseLimit } from '@/lib/cowork-api'
import { recordCoworkWrite } from '@/lib/cowork-audit'
import { supabaseService } from '@/lib/supabase/service'
import { ingestNotesMeeting, parseNotesMeetingBody, TRAILHEAD_NOTES_SOURCE } from '@/lib/meetings/notes-ingest'

// GET /api/cowork/meetings?source=trailhead_notes&limit=50
// Recent meetings, newest first, with their source id so the Mac app can tell
// what the OS already holds.
export async function GET(request: NextRequest) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const sp = request.nextUrl.searchParams
    let query = supabaseService
      .from('meetings')
      .select('id, source, source_id, title, meeting_date, account_id, engagement_id, project_id, product_slug, filed_at, updated_at')
      .order('meeting_date', { ascending: false, nullsFirst: false })
      .limit(parseLimit(sp.get('limit'), 50, 500))
    const source = sp.get('source')
    if (source) query = query.eq('source', source)
    const { data, error } = await query
    if (error) throw new Error(error.message)
    return Response.json({ data: data ?? [] })
  } catch (error) {
    return jsonError(error, 'Failed to load meetings')
  }
}

// POST /api/cowork/meetings: create or update a Trailhead Notes meeting.
// Body: { source_id, title, started_at, duration_seconds, participants,
//         enhanced_md, raw_notes_md, transcript?, account_id?, engagement_id?,
//         project_id?, product_slug? }
export async function POST(request: NextRequest) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const body = await request.json().catch(() => null)
    const input = parseNotesMeetingBody(body)
    const result = await ingestNotesMeeting(input)
    void recordCoworkWrite({
      action: result.created ? 'create' : 'update',
      entity: 'meeting',
      entityId: result.id,
      entityLabel: input.title,
      summary: `${result.created ? 'Filed' : 'Updated'} meeting "${input.title}" from Trailhead Notes`,
      payload: { source: TRAILHEAD_NOTES_SOURCE, source_id: input.sourceId, links: result.links },
    })
    return Response.json(
      { ...result, url: `${request.nextUrl.origin}/crm/meetings/${result.id}` },
      { status: result.created ? 201 : 200 }
    )
  } catch (error) {
    return jsonError(error, 'Failed to save meeting')
  }
}
