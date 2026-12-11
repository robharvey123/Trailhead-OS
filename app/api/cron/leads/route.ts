import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { enrichPending, scanForLeads } from '@/lib/leads/service'
import { withCronMonitor } from '@/lib/monitoring/cron'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Every 10 minutes: find new people in enquiries, inbound mail and Engineer OS
 * leads, then enrich a few of the waiting ones. Nothing reaches the CRM until
 * someone approves it in Leads.
 */
async function handler(request: Request): Promise<Response> {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = createAdminClient() as unknown as SupabaseClient
  try {
    const scan = await scanForLeads(db)
    const enrich = await enrichPending(db, { deadline: Date.now() + 40_000 })
    console.info('[leads] run', { added: scan.added, bumped: scan.bumped, enriched: enrich.done, noMatch: enrich.noMatch, failed: enrich.failed })
    return NextResponse.json({ ok: true, scan, enrich })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Leads run failed' }, { status: 500 })
  }
}

export const GET = withCronMonitor('leads', handler)
