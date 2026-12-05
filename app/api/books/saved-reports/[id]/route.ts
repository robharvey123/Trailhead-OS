import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { cleanParams } from '@/lib/books/reports/saved'
import { isSchedule, nextSendOn, parseRecipients } from '@/lib/books/reports/schedule'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

async function admin() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!roleIsAdmin(profile.role)) return { error: NextResponse.json({ error: 'Admins only' }, { status: 403 }) }
  return { supabase }
}

/** Renames, pins or unpins, or updates the query of a saved report. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await admin()
  if ('error' in auth) return auth.error
  const { id } = await params
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const patch: Record<string, unknown> = {}
  if (typeof body?.name === 'string') {
    const name = body.name.trim()
    if (!name || name.length > 120) return NextResponse.json({ error: 'Give the report a name' }, { status: 400 })
    patch.name = name
  }
  if (typeof body?.pinned === 'boolean') patch.pinned = body.pinned
  if (body?.params !== undefined) patch.params = cleanParams(body.params)
  if (body?.recipients !== undefined) patch.recipients = parseRecipients(body.recipients)
  if (Array.isArray(body?.formats)) {
    const formats = body.formats.filter((f): f is string => f === 'pdf' || f === 'xlsx')
    if (formats.length === 0) return NextResponse.json({ error: 'Pick PDF, Excel or both' }, { status: 400 })
    patch.formats = formats
  }
  if (body?.schedule !== undefined) {
    if (!isSchedule(body.schedule)) return NextResponse.json({ error: 'Unknown schedule' }, { status: 400 })
    const day = Math.round(Number(body.schedule_day ?? 1))
    const max = body.schedule === 'weekly' ? 7 : 28
    if (!(day >= 1 && day <= max)) return NextResponse.json({ error: `Day must be 1 to ${max}` }, { status: 400 })
    if (body.schedule !== 'none' && Array.isArray(patch.recipients) && patch.recipients.length === 0) {
      return NextResponse.json({ error: 'Add at least one email address' }, { status: 400 })
    }
    patch.schedule = body.schedule
    patch.schedule_day = day
    // The first send is the next matching day after today.
    patch.next_send_on = nextSendOn(body.schedule, day, londonToday())
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  const { error } = await auth.supabase.from('saved_reports').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await admin()
  if ('error' in auth) return auth.error
  const { id } = await params
  const { error } = await auth.supabase.from('saved_reports').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}
