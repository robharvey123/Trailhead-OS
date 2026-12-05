import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { deliverSavedReport } from '@/lib/books/reports/deliver'
import { SAVED_COLUMNS, savedFromRow, type SavedReportRow } from '@/lib/books/reports/saved'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Emails a saved report now, to its recipients, for the period it would cover today. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!roleIsAdmin(profile.role)) return NextResponse.json({ error: 'Admins only' }, { status: 403 })
  const { id } = await params
  const db = supabase as unknown as SupabaseClient
  const { data, error } = await db.from('saved_reports').select(SAVED_COLUMNS).eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  const saved = data ? savedFromRow(data as SavedReportRow) : null
  if (!saved) return NextResponse.json({ error: 'Saved report not found' }, { status: 404 })
  const sent = await deliverSavedReport(db, saved, londonToday())
  if (!sent.ok) return NextResponse.json({ error: sent.error }, { status: 400 })
  await db.from('saved_reports').update({ last_sent_at: new Date().toISOString(), last_error: null }).eq('id', id)
  return NextResponse.json({ ok: true, sentTo: sent.sentTo })
}
