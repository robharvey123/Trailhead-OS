import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyLeadSignature } from '@/lib/leads/engineer-os-webhook'
import { isIntakeProduct, secretEnvFor, validateProductEnquiry } from '@/lib/leads/product-intake'
import { ingestProductEnquiry } from '@/lib/leads/product-intake-service'

/**
 * POST /api/webhooks/product-enquiry
 *
 * Signed enquiry intake for engineeros.uk, mvpcricket.app and mvpgolf.app.
 * X-Trailhead-Product picks the product's secret; the HMAC covers
 * "<timestamp>.<raw body>" (see lib/leads/product-intake.ts). Public to
 * middleware; the signature is the auth.
 *
 * 2xx = stored (a replay of the same id is a 200 with duplicate: true),
 * 4xx other than 408/429 = do not retry, 5xx = retry later.
 */
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 32 * 1024

export async function POST(req: NextRequest) {
  const product = req.headers.get('x-trailhead-product')?.trim().toLowerCase()
  if (!isIntakeProduct(product)) {
    return NextResponse.json({ error: 'Unknown or missing X-Trailhead-Product' }, { status: 400 })
  }
  const secret = secretEnvFor(product).map((k) => process.env[k]).find((v) => !!v)
  if (!secret) {
    console.error('[webhooks:product-enquiry] no secret set', { product })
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
    console.warn('[webhooks:product-enquiry] rejected', { product, reason: verified.reason })
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const checked = validateProductEnquiry(raw, product)
  if ('error' in checked) {
    return NextResponse.json({ error: checked.error }, { status: 400 })
  }

  try {
    const result = await ingestProductEnquiry(createAdminClient() as unknown as SupabaseClient, checked.payload)
    // No names, emails or phone numbers in logs.
    console.info('[webhooks:product-enquiry] stored', { product, id: checked.payload.id, kind: checked.payload.kind, ...result, contact_id: undefined, lead_id: undefined })
    return NextResponse.json({ ok: true, duplicate: result.duplicate, outcome: result.outcome })
  } catch (err) {
    console.error('[webhooks:product-enquiry] ingest failed', { product, id: checked.payload.id, message: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: 'Ingest failed' }, { status: 500 })
  }
}
