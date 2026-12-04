import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { parseAssetInput } from '@/lib/books/year-end'
import { lockMessage } from '@/lib/books/year-end-data'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Add an asset to the register. Its depreciation posts every month end from then on. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const parsed = parseAssetInput(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const { data, error } = await (auth.supabase as unknown as SupabaseClient)
    .from('fixed_assets')
    .insert({ ...parsed.value, created_by: auth.user.id })
    .select('id')
    .single<{ id: string }>()
  if (error) return NextResponse.json({ error: lockMessage(error.message) }, { status: 400 })
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
