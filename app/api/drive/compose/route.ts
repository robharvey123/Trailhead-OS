import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { composeDriveScopes } from '@/lib/drive/email'
import { driveConfigured } from '@/lib/google/drive'

export const dynamic = 'force-dynamic'

// GET ?emails=a@x.com,b@y.com[&account=<uuid>][&save=1] → Drive folders to offer first
// when attaching to an email: the recipients, their accounts and that work.
// save=1 (saving an email attachment) also offers records with no folder yet.
// { configured: false } when Drive is not set up.
export async function GET(request: NextRequest) {
  try {
    const { ok, response, supabase } = await getAuthenticatedSupabase()
    if (!ok) return response
    if (!driveConfigured()) return NextResponse.json({ configured: false, scopes: [] })
    const emails = (request.nextUrl.searchParams.get('emails') ?? '').split(',')
    const account = request.nextUrl.searchParams.get('account') || null
    const save = request.nextUrl.searchParams.get('save') === '1'
    const scopes = await composeDriveScopes(supabase, emails, account, { includeWithoutFolder: save })
    return NextResponse.json({ configured: true, scopes })
  } catch (error) {
    console.error('[drive] compose scopes', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not load Drive folders' }, { status: 500 })
  }
}
