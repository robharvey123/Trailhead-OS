import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { cleanParams, listSavedReports } from '@/lib/books/reports/saved'
import { isReportKey } from '@/lib/books/reports/types'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

async function admin() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!roleIsAdmin(profile.role)) return { error: NextResponse.json({ error: 'Admins only' }, { status: 403 }) }
  return { supabase, profile }
}

export async function GET() {
  const auth = await admin()
  if ('error' in auth) return auth.error
  const list = await listSavedReports(auth.supabase as unknown as SupabaseClient)
  if (!list.ready) return NextResponse.json({ error: 'Run the Books reporting SQL first' }, { status: 400 })
  return NextResponse.json({ reports: list.reports })
}

/** Saves a report: { name, report_key, params, pinned? }. */
export async function POST(request: Request) {
  const auth = await admin()
  if ('error' in auth) return auth.error
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 120) return NextResponse.json({ error: 'Give the report a name' }, { status: 400 })
  if (!isReportKey(body?.report_key)) return NextResponse.json({ error: 'Unknown report' }, { status: 400 })
  const { data, error } = await auth.supabase
    .from('saved_reports')
    .insert({ name, report_key: body.report_key, params: cleanParams(body.params), pinned: body.pinned === true, created_by: auth.profile.id })
    .select('id')
    .single()
  if (error) {
    const missing = /saved_reports/.test(error.message) && /does not exist|schema cache/.test(error.message)
    return NextResponse.json({ error: missing ? 'Run the Books reporting SQL first' : error.message }, { status: 400 })
  }
  return NextResponse.json({ id: data.id }, { status: 201 })
}
