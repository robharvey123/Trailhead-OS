import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { canReadQuote } from '@/lib/quotes/os-access'

/**
 * Archive or restore a quote. Body: { archived: boolean } (default true).
 * Archiving only stamps archived_at: the client link, acceptance and invoice
 * link are untouched, so restoring puts the quote back exactly as it was.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response

  const { id } = await params
  if (!(await canReadQuote(auth.supabase, id))) {
    return NextResponse.json({ error: 'Quote not found' }, { status: 404 })
  }

  const body = (await request.json().catch(() => ({}))) as { archived?: unknown }
  const archived = body.archived !== false
  const archivedAt = archived ? new Date().toISOString() : null

  const { error } = await auth.supabase.from('quotes').update({ archived_at: archivedAt }).eq('id', id).is('deleted_at', null)
  if (error) {
    const missing = /archived_at/.test(error.message ?? '')
    return NextResponse.json(
      { error: missing ? 'Archiving needs a database update first (quotes archived_at column).' : error.message || 'Failed to update quote' },
      { status: missing ? 503 : 500 }
    )
  }
  return NextResponse.json({ archived, archived_at: archivedAt })
}
