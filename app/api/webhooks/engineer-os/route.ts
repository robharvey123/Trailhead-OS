import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateLeadPayload, verifyLeadSignature } from '@/lib/leads/engineer-os-webhook'

/**
 * POST /api/webhooks/engineer-os
 *
 * Signed lead webhook from engineeros.uk. Verifies the HMAC, then hands the
 * whole lead to ingest_engineer_os_lead() (one transaction, idempotent on the
 * payload id). Public to middleware; the signature is the auth.
 *
 * Responses the sender relies on: 2xx = done (including a replay), 4xx other
 * than 408/429 = do not retry, 5xx = retry later.
 */
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 32 * 1024

export async function POST(req: NextRequest) {
  const secret = process.env.ENGINEER_OS_LEAD_WEBHOOK_SECRET
  if (!secret) {
    console.error('[webhooks:engineer-os] ENGINEER_OS_LEAD_WEBHOOK_SECRET is not set')
    return NextResponse.json({ error: 'Not configured' }, { status: 503 })
  }

  const body = await req.text()
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const verified = verifyLeadSignature({
    body,
    secret,
    timestamp: req.headers.get('x-trailhead-timestamp'),
    signature: req.headers.get('x-trailhead-signature'),
  })
  if (!verified.ok) {
    console.warn('[webhooks:engineer-os] rejected', { reason: verified.reason })
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const checked = validateLeadPayload(raw)
  if ('error' in checked) {
    return NextResponse.json({ error: checked.error }, { status: 400 })
  }
  const { payload } = checked

  const admin = createAdminClient()
  const { data, error } = await admin.rpc('ingest_engineer_os_lead', { p: payload })
  if (error) {
    // 22023 = the function refused the payload; anything else is ours to retry.
    const status = error.code === '22023' ? 400 : 500
    console.error('[webhooks:engineer-os] ingest failed', { id: payload.id, code: error.code, message: error.message })
    return NextResponse.json({ error: status === 400 ? error.message : 'Ingest failed' }, { status })
  }

  const result = (data ?? {}) as { duplicate?: boolean; contact_id?: string; matched_existing?: boolean }
  // No phone numbers or emails in logs.
  console.info('[webhooks:engineer-os] lead', {
    id: payload.id,
    kind: payload.kind,
    duplicate: Boolean(result.duplicate),
    matched_existing: Boolean(result.matched_existing),
  })
  return NextResponse.json({ ok: true, duplicate: Boolean(result.duplicate), contact_id: result.contact_id ?? null })
}
