'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import { getTokenForUser } from '@/lib/google/mailbox'
import { pullEventsFromGoogleCalendar } from '@/lib/google/calendar'
import { isInvalidGrant, markTokenNeedsReconnect } from '@/lib/google/oauth'

export type CalendarSyncResult = { ok: true; synced: number } | { ok: false; error: string }

/** Pull the signed-in person's own primary Google calendar now (the cron also does this every run). */
export async function syncMyCalendar(): Promise<CalendarSyncResult> {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) return { ok: false, error: 'Sign in again.' }
  const token = await getTokenForUser(profile.id)
  if (!token) return { ok: false, error: 'Connect your Google account in Settings first.' }
  const now = new Date()
  const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
  const to = new Date(now.getTime() + 60 * 86400000).toISOString()
  try {
    const res = await pullEventsFromGoogleCalendar(token, 'primary', from, to, profile.id, false)
    revalidatePath('/sales/calendar')
    return { ok: true, synced: res.synced }
  } catch (err) {
    if (isInvalidGrant(err)) {
      await markTokenNeedsReconnect(token.id)
      return { ok: false, error: 'Google needs reconnecting (Settings).' }
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Calendar sync failed' }
  }
}
