import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { createClient as createServiceClient } from '@/lib/supabase/service'
import { getMailboxTokenFor, runWithMailbox } from './mailbox'

/**
 * Wrap a Gmail/Inbox route so every Google call in it uses the signed-in
 * person's own connection. A seat without one gets a 409 asking them to
 * connect; owner/admin fall back to the owner's connection.
 */
export function withMailbox<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    const auth = await getAuthenticatedSupabase()
    if (!auth.ok) return auth.response
    const { data: profile } = await createServiceClient().from('profiles').select('role').eq('id', auth.user.id).maybeSingle()
    const isSeat = profile?.role === 'sales' || profile?.role === 'team'
    const token = await getMailboxTokenFor(auth.user.id, isSeat)
    if (!token) {
      return NextResponse.json({ error: 'Connect your Google account first (Settings).' }, { status: 409 })
    }
    return runWithMailbox(token.id, () => handler(...args))
  }
}
