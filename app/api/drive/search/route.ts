import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { driveConfigured, searchDriveFiles } from '@/lib/google/drive'

export const dynamic = 'force-dynamic'

// GET ?q=<text> → files in the Trailhead Shared Drive whose name contains the words.
export async function GET(request: NextRequest) {
  try {
    const { ok, response } = await getAuthenticatedSupabase()
    if (!ok) return response
    if (!driveConfigured()) return NextResponse.json({ configured: false, files: [] })
    const q = (request.nextUrl.searchParams.get('q') ?? '').slice(0, 120)
    const files = q.trim().length >= 2 ? await searchDriveFiles(q) : []
    return NextResponse.json({ configured: true, files })
  } catch (error) {
    console.error('[drive] search', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not search Drive' }, { status: 500 })
  }
}
