import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getAcceptedSelection } from '@/lib/quotes/publish'
import { londonToday } from '@/lib/quotes/projection'
import { createRetainerFromQuote, replaceRetainerLines } from '@/lib/retainers/data'
import { resolveRetainerLinks } from '@/lib/retainers/links'
import { RetainerBody } from '@/lib/retainers/packages'
import { firstBillingDate } from '@/lib/retainers/schedule'
import type { QuoteLineItem } from '@/lib/types'

/**
 * POST { quote_id }  make the retainer for an accepted quote's monthly lines.
 * POST { ...retainer, lines }  make one by hand.
 */
export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  try {
    if (typeof body.quote_id === 'string') {
      // The session must be able to see the quote.
      const { data: quote } = await auth.supabase.from('quotes').select('id, line_items').eq('id', body.quote_id).maybeSingle()
      if (!quote) return NextResponse.json({ error: 'Quote not found' }, { status: 404 })
      const accepted = await getAcceptedSelection(quote.id as string)
      const items = (quote.line_items as QuoteLineItem[] | null) ?? []
      const counted = accepted ? [...accepted.ids] : items.map((i) => i.id)
      const made = await createRetainerFromQuote({ quoteId: quote.id as string, countedIds: counted, signer: null, today: londonToday() })
      if (!made) return NextResponse.json({ error: 'This quote has no monthly lines to bill.' }, { status: 400 })
      return NextResponse.json({ id: made.id }, { status: made.created ? 201 : 200 })
    }

    const parsed = RetainerBody.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid retainer' }, { status: 400 })
    const { lines, engagement_id, project_id, ...fields } = parsed.data
    const links = await resolveRetainerLinks(auth.supabase, { engagement_id, project_id })
    const { data, error } = await auth.supabase
      .from('retainers')
      .insert({
        ...fields,
        // Only written when set, so a retainer still saves before the link SQL is run.
        ...(links.engagement_id ? { engagement_id: links.engagement_id } : {}),
        ...(links.project_id ? { project_id: links.project_id } : {}),
        notes: fields.notes || null,
        end_date: fields.end_date || null,
        status: 'active',
        next_invoice_date: firstBillingDate(fields.start_date, fields.billing_day),
      })
      .select('id')
      .single()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await replaceRetainerLines(data.id as string, lines)
    return NextResponse.json({ id: data.id }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to create retainer' }, { status: 500 })
  }
}

export async function GET() {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { data, error } = await auth.supabase.from('retainers').select('*, retainer_lines(*)').order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ retainers: data })
}

