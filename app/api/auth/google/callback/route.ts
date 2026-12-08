import { NextResponse, type NextRequest } from 'next/server'
import { clearOAuthState, verifyOAuthCallback } from '@/lib/auth/oauth-state'
import { google } from 'googleapis'
import { getOAuthClient, getTokensFromCode, refreshTokenStorage } from '@/lib/google/oauth'
import { createClient } from '@/lib/supabase/service'
import { createClient as createSessionClient } from '@/lib/supabase/server'
import { getCurrentProfile, roleIsSeat } from '@/lib/auth/roles'

export async function GET(request: NextRequest) {
  return clearOAuthState(await handleCallback(request), 'google')
}

async function handleCallback(request: NextRequest): Promise<NextResponse> {
  const profile = await getCurrentProfile(await createSessionClient()).catch(() => null)
  const isSeat = roleIsSeat(profile?.role)
  // Seats land back on their own Settings page; owner/admin on Calendar integrations.
  const back = (status: string) =>
    NextResponse.redirect(new URL(isSeat ? `/sales/settings?google=${status}` : `/calendar/integrations?google=${status}`, request.url))

  // Owner/admin (or a seat, for itself) + matching state, or nothing is stored. See lib/auth/oauth-state.
  if (!profile || !(await verifyOAuthCallback(request, 'google'))) {
    return back('error')
  }

  const code = request.nextUrl.searchParams.get('code')

  if (!code) {
    return back('error')
  }

  try {
    const tokens = await getTokensFromCode(code)
    const client = getOAuthClient()
    client.setCredentials(tokens)

    const oauth2 = google.oauth2({ auth: client, version: 'v2' })
    const { data: userInfo } = await oauth2.userinfo.get()
    const email = userInfo.email

    if (!email || !tokens.access_token || !tokens.refresh_token) {
      throw new Error('Google OAuth response was missing required fields')
    }

    const supabase = createClient()

    // A seat may only connect its own address (the one it signs in with), so
    // nobody can attach someone else's mailbox to their login.
    if (isSeat) {
      const { data: authUser } = await supabase.auth.admin.getUserById(profile.id)
      if ((authUser?.user?.email ?? '').toLowerCase() !== email.toLowerCase()) return back('wrong_account')
    }

    // Check if this Google account is already connected
    const { data: existing } = await supabase
      .from('google_tokens')
      .select('id, user_id')
      .eq('email', email)
      .maybeSingle()

    // Already someone else's connection: leave it alone.
    if (existing && existing.user_id && existing.user_id !== profile.id) return back('taken')

    if (existing) {
      // Update existing account tokens
      await supabase
        .from('google_tokens')
        .update({
          access_token: tokens.access_token,
          ...refreshTokenStorage(tokens.refresh_token),
          token_type: tokens.token_type ?? 'Bearer',
          expiry_date: tokens.expiry_date ?? null,
          scope: tokens.scope ?? null,
          user_id: profile.id,
          // Fresh grant clears any prior invalid_grant reconnect flag.
          needs_reconnect: false,
          auth_error: null,
          auth_error_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
    } else {
      // Insert new account
      const { error: insertError } = await supabase.from('google_tokens').insert({
        access_token: tokens.access_token,
        ...refreshTokenStorage(tokens.refresh_token),
        token_type: tokens.token_type ?? 'Bearer',
        expiry_date: tokens.expiry_date ?? null,
        scope: tokens.scope ?? null,
        email,
        label: email,
        user_id: profile.id,
      })

      if (insertError) {
        throw insertError
      }
    }

    return back('connected')
  } catch {
    return back('error')
  }
}
