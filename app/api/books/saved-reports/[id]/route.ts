import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { cleanParams } from '@/lib/books/reports/saved'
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
