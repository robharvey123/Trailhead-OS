import { NextRequest, NextResponse } from 'next/server'
import { importConnectionsCsv, matchContactsToConnections } from '@/lib/crm/linkedin-connections'
import { requireMessagingOwner } from '@/lib/messaging/owner'

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_CSV = 8 * 1024 * 1024

/**
 * Upload LinkedIn's Connections.csv export (the body is the file's text), then
 * match contacts against it. With an empty body, just runs the matching again.
 * Owner only.
 */
export async function POST(request: NextRequest) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const text = await request.text()
  if (text.length > MAX_CSV) return NextResponse.json({ error: 'That file is too large' }, { status: 413 })
  try {
    const imported = text.trim() ? await importConnectionsCsv(auth.service, text) : null
    const matched = await matchContactsToConnections(auth.service)
    return NextResponse.json({ ok: true, imported, matched })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Import failed' }, { status: 400 })
  }
}
