import { NextResponse } from 'next/server'
import { appUrl } from '@/lib/auth/app-url'
import { getCurrentProfile } from '@/lib/auth/roles'
import { deleteSession, createSession } from '@/lib/personal/enable-banking'
import { saveBankAccounts, syncPersonal } from '@/lib/personal/sync'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const maxDuration = 60

const back = (query: string) => NextResponse.redirect(`${appUrl()}/personal/accounts?${query}`)

/**
 * The bank sends Rob back here after consent. Owner only: the session cookie
 * must be the owner's, and the state must match a connection we started.
 */
export async function GET(request: Request) {
  const profile = await getCurrentProfile(await createClient())
  if (profile?.role !== 'owner') return NextResponse.json({ error: 'Not authorised' }, { status: 403 })

  const url = new URL(request.url)
  const state = url.searchParams.get('state') ?? ''
  const code = url.searchParams.get('code')
  const admin = createAdminClient()
  const { data: conn } = state
    ? await admin.from('personal_connections').select('id, status, session_id, bank_name, label').eq('auth_state', state).eq('kind', 'bank').maybeSingle()
    : { data: null }
  if (!conn) return back('bank_error=' + encodeURIComponent('That bank link has expired. Start again.'))

  const bankError = url.searchParams.get('error')
  if (bankError || !code) {
    // A first-time connection that never finished is removed; a renewal keeps its old state.
    if (conn.status === 'pending') await admin.from('personal_connections').delete().eq('id', conn.id)
    else await admin.from('personal_connections').update({ auth_state: null }).eq('id', conn.id)
    const reason = url.searchParams.get('error_description') || bankError || 'The bank did not return a code.'
    return back('bank_error=' + encodeURIComponent(`Not connected: ${reason}`))
  }

  try {
    const session = await createSession(code)
    if (conn.session_id && conn.session_id !== session.session_id) await deleteSession(conn.session_id as string)
    await admin
      .from('personal_connections')
      .update({
        session_id: session.session_id,
        consent_expires_at: session.access?.valid_until ?? null,
        status: 'active',
        auth_state: null,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', conn.id)
    await saveBankAccounts(admin, conn.id as string, (conn.bank_name as string) || (conn.label as string), session.accounts ?? [])
    await syncPersonal(admin, conn.id as string).catch(() => undefined)
    return back('connected=' + encodeURIComponent(String(conn.label)))
  } catch (err) {
    if (conn.status === 'pending') await admin.from('personal_connections').delete().eq('id', conn.id)
    return back('bank_error=' + encodeURIComponent(err instanceof Error ? err.message : 'Could not finish connecting.'))
  }
}
