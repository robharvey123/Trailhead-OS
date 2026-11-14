import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import {
  googleCalendarSyncStatus,
  googleMailSyncStatus,
  type GoogleSyncStatus,
  type GoogleSyncTokenFields,
} from '@/lib/sync-status'

/**
 * The Google syncs' real state, for the client components that are not handed
 * it by their page (the Settings integrations card, and the "Sync now" button
 * in the account and contact email sections).
 *
 * Read with the caller's own session, so row security decides what comes back:
 * `google_tokens` is admin-only, and anyone else is told nothing is connected.
 */
export async function GET() {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response

  const { data } = await auth.supabase
    .from('google_tokens')
    .select('needs_reconnect, auth_error, last_calendar_sync_at, last_gmail_sync_at, created_at')
    .order('created_at')

  const tokens = (data ?? []) as GoogleSyncTokenFields[]
  const body: GoogleSyncStatus = {
    calendar: googleCalendarSyncStatus(tokens),
    mail: googleMailSyncStatus(tokens),
  }
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
}
