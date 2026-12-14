import { NextRequest, NextResponse } from 'next/server'
import { decideSuggestion } from '@/lib/crm/linkedin-connections'
import { requireMessagingOwner } from '@/lib/messaging/owner'

export const runtime = 'nodejs'

/** Yes or no to a suggested LinkedIn profile for a contact: { accept: boolean }. Owner only. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as { accept?: unknown }
  if (typeof body.accept !== 'boolean') return NextResponse.json({ error: 'accept must be true or false' }, { status: 400 })
  try {
    const r = await decideSuggestion(auth.service, id, body.accept)
    return NextResponse.json({ ok: true, ...r })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not save' }, { status: 400 })
  }
}
