import { after, NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { safeEqual } from '@/lib/auth/safe-equal'
import { describeAccount } from '@/lib/messaging/accounts'
import { backfillAccount } from '@/lib/messaging/backfill'
import type { MessagingAccount } from '@/lib/messaging/types'
import { getAccount, unipileWebhookSecret } from '@/lib/messaging/unipile/client'
import { createClient as createServiceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const maxDuration = 300

const PENDING_WINDOW_MS = 2 * 60 * 60 * 1000

/**
 * Hosted auth callback (notify_url): Unipile posts { status, account_id, name }
 * once the QR scan completes. `name` is the messaging_accounts row we created
 * when Rob pressed Connect; the key query param is our webhook secret, and the
 * account is re-read from Unipile before we trust it.
 */
export async function POST(request: NextRequest) {
  const secret = unipileWebhookSecret()
  if (!secret || !safeEqual(request.nextUrl.searchParams.get('key'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const body = (await request.json().catch(() => null)) as { status?: string; account_id?: string; name?: string } | null
  const externalId = body?.account_id?.trim()
  const rowId = body?.name?.trim()
  if (!externalId || !rowId || !/^[0-9a-f-]{36}$/i.test(rowId)) return NextResponse.json({ error: 'Bad payload' }, { status: 400 })

  const supabase = createServiceClient() as unknown as SupabaseClient
  const { data: row } = await supabase.from('messaging_accounts').select('*').eq('id', rowId).maybeSingle()
  const account = row as MessagingAccount | null
  if (!account) return NextResponse.json({ error: 'Unknown connection' }, { status: 404 })
  const fresh = Date.now() - new Date(account.updated_at).getTime() < PENDING_WINDOW_MS
  const isReconnect = account.external_account_id === externalId
  if (!isReconnect && !(account.status === 'pending' && fresh)) {
    return NextResponse.json({ error: 'Connection expired' }, { status: 409 })
  }

  // Proves the account exists in our Unipile workspace.
  try {
    await getAccount(externalId)
  } catch {
    return NextResponse.json({ error: 'Account not found on Unipile' }, { status: 400 })
  }

  // One row per Unipile account: an older disconnected row for the same id gives way.
  await supabase.from('messaging_accounts').update({ external_account_id: null }).eq('external_account_id', externalId).neq('id', account.id)

  const described = await describeAccount(account.channel, externalId)
  const { data: updated, error } = await supabase
    .from('messaging_accounts')
    .update({ external_account_id: externalId, status: 'connected', status_detail: null, ...described })
    .eq('id', account.id)
    .select('*')
    .single()
  if (error || !updated) return NextResponse.json({ error: error?.message ?? 'Save failed' }, { status: 500 })

  // Pull the last 30 days for chats with CRM contacts once the response is sent.
  after(async () => {
    try {
      await backfillAccount(supabase, updated as MessagingAccount, { days: 30, maxChats: 60 })
    } catch (err) {
      console.error('Messaging backfill after connect failed:', err instanceof Error ? err.message : err)
    }
  })
  return NextResponse.json({ received: true })
}
