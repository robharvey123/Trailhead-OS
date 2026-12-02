import { NextResponse } from 'next/server'
import { notFound, redirect } from 'next/navigation'
import { ZodError } from 'zod'
import { isAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { RfiError } from '@/lib/rfi/server'

/**
 * Shared bits for the RFI route handlers.
 *
 * OS routes: a signed-in owner/admin session only (the RLS policy on every RFI
 * table is the same rule). The API key path is deliberately not honoured here:
 * Cowork has its own routes under /api/cowork/rfis.
 */
export async function requireRfiAdmin(): Promise<NextResponse | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })
  if (!(await isAdmin(supabase))) return NextResponse.json({ error: 'You do not have access to information requests.' }, { status: 403 })
  return null
}

export function rfiErrorResponse(error: unknown, fallback = 'Something went wrong. Please try again.', headers?: HeadersInit) {
  if (error instanceof RfiError) {
    return NextResponse.json({ error: error.message, ...(error.details ?? {}) }, { status: error.status, headers })
  }
  if (error instanceof ZodError) {
    const first = error.issues[0]
    return NextResponse.json(
      { error: first ? `Check ${first.path.join('.') || 'the details'}: ${first.message}` : 'Please check the details and try again.' },
      { status: 400, headers }
    )
  }
  console.error('[rfi]', error)
  return NextResponse.json({ error: fallback }, { status: 500, headers })
}

/** Headers for every public response: never cached, never indexed, no referrer. */
export const PUBLIC_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}

export function publicJson(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return NextResponse.json(body, { status: init.status ?? 200, headers: { ...PUBLIC_HEADERS, ...(init.headers ?? {}) } })
}

/** The one answer for any bad, expired, revoked or closed link. */
export function inactiveLinkResponse() {
  return publicJson({ error: 'This link is no longer active.', code: 'inactive' }, { status: 410 })
}

/** Server pages: signed-in owner or admin, else login or a 404. */
export async function assertRfiAdminPage(): Promise<void> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  if (!(await isAdmin(supabase))) notFound()
}
