import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { listThreads, type InboxFolder } from '@/lib/db/inbox'
import { NextRequest, NextResponse } from 'next/server'
import { roleIsSeat } from '@/lib/auth/roles'

async function handleGET(request: NextRequest) {
  try {
    const { ok, response: authResponse, supabase, user } = await getAuthenticatedSupabase()
    if (!ok) return authResponse

    const url = new URL(request.url)
    // ?mine=1 is the Inbox: only the caller's mailbox (plus the owner's shared,
    // unowned rows for non-seats). Without it (CRM pages) RLS alone decides.
    let mailbox: { mailboxUserId?: string; includeShared?: boolean } = {}
    if (url.searchParams.get('mine') === '1') {
      const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
      mailbox = { mailboxUserId: user.id, includeShared: !roleIsSeat(profile?.role) }
    }
    const threads = await listThreads(
      {
        folder: (url.searchParams.get('folder') as InboxFolder) || 'all',
        accountId: url.searchParams.get('account_id') || undefined,
        search: url.searchParams.get('search') || undefined,
        ...mailbox,
      },
      supabase
    )
    return NextResponse.json({ threads })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load inbox'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export const GET = handleGET
