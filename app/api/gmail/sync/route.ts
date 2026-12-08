import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { syncMailbox } from '@/lib/google/gmail-sync'
import { withMailbox } from '@/lib/google/mailbox-route'

export const maxDuration = 60

// On-demand Gmail sync.
// POST {}                                  → incremental (same as the cron)
// POST { backfill: true, sinceDays: 90 }   → re-read the last N days; run again while `remaining` > 0
// Legacy { sinceDays: n } with n >= 30 is treated as a backfill.
async function handlePOST(request: NextRequest) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response

  try {
    const body = await request.json().catch(() => ({}))
    const sinceDays = Number(body.sinceDays) > 0 ? Math.min(Number(body.sinceDays), 365) : 14
    const backfill = body.backfill === true || sinceDays >= 30
    const result = await syncMailbox({ sinceDays, backfill, budgetMs: 40_000 })
    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to sync Gmail' },
      { status: 500 }
    )
  }
}

export const POST = withMailbox(handlePOST)
