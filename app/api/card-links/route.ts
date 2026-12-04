import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createCardLink, listCardLinks, settleOrder } from '@/lib/revolut/card-links'
import { merchantConfigured } from '@/lib/revolut/merchant'

export const runtime = 'nodejs'

type EntityType = 'invoice' | 'quote'

/**
 * Session gate: the caller must be able to read the invoice or quote through
 * RLS before any service-role helper runs for it.
 */
async function authorise(entityType: unknown, entityId: unknown) {
  if ((entityType !== 'invoice' && entityType !== 'quote') || typeof entityId !== 'string' || !entityId) {
    return { ok: false as const, response: NextResponse.json({ error: 'entity_type and entity_id are required' }, { status: 400 }) }
  }
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { data } = await supabase
    .from(entityType === 'invoice' ? 'invoices' : 'quotes')
    .select('id')
    .eq('id', entityId)
    .is('deleted_at', null)
    .maybeSingle()
  if (!data) return { ok: false as const, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  return { ok: true as const, user, entityType: entityType as EntityType, entityId }
}

export async function GET(request: NextRequest) {
  const auth = await authorise(request.nextUrl.searchParams.get('entity_type'), request.nextUrl.searchParams.get('entity_id'))
  if (!auth.ok) return auth.response
  return NextResponse.json({ configured: merchantConfigured(), links: await listCardLinks(auth.entityType, auth.entityId) })
}

/**
 * { entity_type, entity_id, amount? }            create (or reuse) a card link
 * { entity_type, entity_id, action: 'refresh' }  re-read open links from Revolut
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const auth = await authorise(body.entity_type, body.entity_id)
  if (!auth.ok) return auth.response
  if (!merchantConfigured()) {
    return NextResponse.json({ error: 'Card payments are not set up yet. Add REVOLUT_MERCHANT_SECRET_KEY in Vercel.' }, { status: 400 })
  }

  try {
    if (body.action === 'refresh') {
      const links = await listCardLinks(auth.entityType, auth.entityId)
      for (const link of links.filter((l) => ['pending', 'processing', 'authorised'].includes(l.state))) {
        await settleOrder(link.order_id)
      }
    } else {
      const amount = body.amount == null || body.amount === '' ? undefined : Number(body.amount)
      if (amount !== undefined && !Number.isFinite(amount)) {
        return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
      }
      await createCardLink({ entityType: auth.entityType, entityId: auth.entityId, amount, userId: auth.user.id })
    }
    return NextResponse.json({ configured: true, links: await listCardLinks(auth.entityType, auth.entityId) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Card link failed' }, { status: 500 })
  }
}
