import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { safeEqual } from '@/lib/auth/safe-equal'
import { accountByExternalId } from '@/lib/messaging/accounts'
import { ingestChat } from '@/lib/messaging/ingest'
import { unipileWebhookSecret } from '@/lib/messaging/unipile/client'
import { accountStatusFromWebhook, fromWebhook, mapAccountStatus } from '@/lib/messaging/unipile/normalise'
import { createClient as createServiceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Unipile webhooks: new/edited/deleted messages ('messaging' source) and
 * account status changes ('account_status' source). Unipile does not sign
 * bodies; it echoes the secret we gave it in the Unipile-Auth header.
 */
export async function POST(request: NextRequest) {
  const secret = unipileWebhookSecret()
  if (!secret) return NextResponse.json({ error: 'Unipile webhook is not configured' }, { status: 500 })
  if (!safeEqual(request.headers.get('unipile-auth'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => null)) as unknown
  const supabase = createServiceClient() as unknown as SupabaseClient

  const status = accountStatusFromWebhook(body)
  if (status) {
    const account = await accountByExternalId(supabase, status.externalAccountId)
    if (account && account.status !== 'disconnected') {
      const mapped = mapAccountStatus(status.message)
      await supabase.from('messaging_accounts').update({ status: mapped.status, status_detail: mapped.detail }).eq('id', account.id)
    }
    return NextResponse.json({ received: true })
  }

  const msg = fromWebhook(body)
  if (!msg) return NextResponse.json({ received: true, skipped: 'event' })

  const account = await accountByExternalId(supabase, msg.externalAccountId)
  if (!account || account.status === 'disconnected') return NextResponse.json({ received: true, skipped: 'account' })

  try {
    const result = await ingestChat(supabase, account, [msg])
    return NextResponse.json({ received: true, stored: result.stored })
  } catch (err) {
    // 500 so Unipile retries; the Sync button is the backstop.
    console.error('Unipile webhook ingest failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Ingest failed' }, { status: 500 })
  }
}
