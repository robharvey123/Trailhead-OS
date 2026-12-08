import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { pullReceiptEmails } from '@/lib/receipts/email'
import { processStuck, rematchWaiting } from '@/lib/receipts/service'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Every 10 minutes: read new receipt emails, retry receipts a timed-out upload
 * left half read, then try again to match receipts still waiting for their
 * bank line (card payments often post a day or two after the receipt).
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = createAdminClient() as unknown as SupabaseClient
  const deadline = Date.now() + 45_000
  try {
    const email = await pullReceiptEmails(db, { deadline: Date.now() + 30_000 })
    const retried = await processStuck(db, { deadline })
    const rematch = await rematchWaiting(db, { deadline })
    return NextResponse.json({ ok: true, email, retried, rematch })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Receipts run failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('receipts', handler)
