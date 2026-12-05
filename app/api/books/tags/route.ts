import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { loadDimensions } from '@/lib/books/reports/dimensions-data'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/** The record each kind of posting source lives in, and the tags it can carry. */
const TABLES = {
  invoice: { table: 'invoices', columns: ['account_id', 'engagement_id'] },
  expense: { table: 'expenses', columns: ['account_id', 'engagement_id', 'project_id'] },
  bill: { table: 'bills', columns: ['account_id', 'engagement_id', 'project_id'] },
  bank: { table: 'bank_transactions', columns: ['account_id', 'engagement_id', 'project_id'] },
} as const
type Kind = keyof typeof TABLES

const UUID = /^[0-9a-f-]{36}$/i

async function admin() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!roleIsAdmin(profile.role)) return { error: NextResponse.json({ error: 'Admins only' }, { status: 403 }) }
  return { supabase }
}

/** Clients, engagements and projects to tag with. */
export async function GET() {
  const auth = await admin()
  if ('error' in auth) return auth.error
  const { lookups } = await loadDimensions(auth.supabase as unknown as SupabaseClient)
  const sort = (list: Array<{ id: string; name: string }>) => list.sort((a, b) => a.name.localeCompare(b.name))
  return NextResponse.json({
    clients: sort([...lookups.clients].map(([id, name]) => ({ id, name }))),
    engagements: sort([...lookups.engagements].map(([id, e]) => ({ id, name: e.name, client: e.client }))),
    projects: sort([...lookups.projects].map(([id, p]) => ({ id, name: p.name, engagement: p.engagement, client: p.client }))),
  })
}

/** Tags an invoice, expense, bill or bank line: { kind, id, account_id?, engagement_id?, project_id? }. Null clears a tag. */
export async function PATCH(request: Request) {
  const auth = await admin()
  if ('error' in auth) return auth.error
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const kind = body?.kind as Kind
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!TABLES[kind] || !UUID.test(id)) return NextResponse.json({ error: 'Unknown record' }, { status: 400 })
  const patch: Record<string, string | null> = {}
  for (const col of TABLES[kind].columns) {
    if (!(col in (body ?? {}))) continue
    const v = body?.[col]
    if (v === null || v === '') patch[col] = null
    else if (typeof v === 'string' && UUID.test(v)) patch[col] = v
    else return NextResponse.json({ error: `Bad ${col}` }, { status: 400 })
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  const { error } = await auth.supabase.from(TABLES[kind].table).update(patch).eq('id', id)
  if (error) {
    const missing = /column .* does not exist|schema cache/.test(error.message)
    return NextResponse.json({ error: missing ? 'Run the Books reporting SQL first' : error.message }, { status: 400 })
  }
  return NextResponse.json({ ok: true })
}
