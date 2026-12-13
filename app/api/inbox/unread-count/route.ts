import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getUnreadMailCount } from '@/lib/notifications/unread'

// The sidebar Inbox badge polls this on navigation and tab focus, because the
// OS layout that first renders the badge is not re-rendered by Next on client
// navigations.
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const { ok, response, supabase, user } = await getAuthenticatedSupabase()
    if (!ok) return response
    const count = await getUnreadMailCount(supabase, user.id)
    return NextResponse.json({ count }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to count unread mail'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
