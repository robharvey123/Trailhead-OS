import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { createClient as createServiceClient } from '@/lib/supabase/service'
import { getCurrentProfile, roleIsSeat } from '@/lib/auth/roles'

/**
 * Disconnect the signed-in person's own Google account(s). Never anyone
 * else's: Rob disconnecting must not drop Fran's mailbox, and the other way round.
 * Synced mail stays (it is still theirs, by mailbox_user_id).
 */
export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response

  const profile = await getCurrentProfile(auth.supabase).catch(() => null)
  const db = createServiceClient()
  await db.from('google_tokens').delete().eq('user_id', auth.user.id)

  const target = roleIsSeat(profile?.role) ? '/sales/settings?google=disconnected' : '/calendar/integrations?google=disconnected'
  return NextResponse.redirect(new URL(target, request.url), 303)
}
