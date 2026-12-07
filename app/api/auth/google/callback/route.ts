import { NextResponse, type NextRequest } from 'next/server'
import { clearOAuthState, verifyOAuthCallback } from '@/lib/auth/oauth-state'
import { google } from 'googleapis'
import { getOAuthClient, getTokensFromCode, refreshTokenStorage } from '@/lib/google/oauth'
import { createClient } from '@/lib/supabase/service'

export async function GET(request: NextRequest) {
  return clearOAuthState(await handleCallback(request), 'google')
}

async function handleCallback(request: NextRequest): Promise<NextResponse> {
  // Owner/admin session + matching state, or nothing is stored. See lib/auth/oauth-state.
  if (!(await verifyOAuthCallback(request, 'google'))) {
    return NextResponse.redirect(new URL('/calendar/integrations?google=error', request.url))
  }

  const code = request.nextUrl.searchParams.get('code')

  if (!code) {
    return NextResponse.redirect(new URL('/calendar/integrations?google=error', request.url))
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

    // Check if this Google account is already connected
    const { data: existing } = await supabase
      .from('google_tokens')
      .select('id')
      .eq('email', email)
      .maybeSingle()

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
      })

      if (insertError) {
        throw insertError
      }
    }

    return NextResponse.redirect(new URL('/calendar/integrations?google=connected', request.url))
  } catch {
    return NextResponse.redirect(new URL('/calendar/integrations?google=error', request.url))
  }
}
