import { NextRequest, NextResponse } from 'next/server'
import { verifyWebhookSignature, type GcEvent } from '@/lib/gocardless/client'
import { handleEvent } from '@/lib/retainers/sync'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * GoCardless webhook. Signed with the endpoint secret (Webhook-Signature).
 * Each event is stored once by id; handled events are skipped on replay.
 * Every resource is re-read from the API, so the body is only a trigger.
 * A 498 tells GoCardless the signature was bad, as its docs ask.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text()
  const secret = process.env.GOCARDLESS_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'GoCardless webhook is not configured' }, { status: 400 })
  if (!verifyWebhookSignature(rawBody, request.headers.get('webhook-signature'), secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 498 })
  }

  let events: GcEvent[]
  try {
    events = ((JSON.parse(rawBody) as { events?: GcEvent[] }).events ?? []).filter((e) => e && typeof e.id === 'string')
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }

  let failed = 0
  for (const event of events) {
    const { data: seen } = await supabaseService.from('gocardless_events').select('processed_at').eq('id', event.id).maybeSingle()
    if (seen?.processed_at) continue
    if (!seen) {
      await supabaseService
        .from('gocardless_events')
        .insert({ id: event.id, resource_type: event.resource_type, action: event.action, payload: event as unknown as Record<string, unknown> })
    }
    try {
      await handleEvent(event)
      await supabaseService.from('gocardless_events').update({ processed_at: new Date().toISOString(), error: null }).eq('id', event.id)
    } catch (err) {
      failed++
      const message = err instanceof Error ? err.message : String(err)
      console.error('[gocardless] event failed', event.id, message)
      await supabaseService.from('gocardless_events').update({ error: message.slice(0, 500) }).eq('id', event.id)
    }
  }
  // 500 makes GoCardless resend the batch; handled events are skipped then.
  if (failed > 0) return NextResponse.json({ error: `${failed} event(s) failed` }, { status: 500 })
  return NextResponse.json({ received: events.length })
}
