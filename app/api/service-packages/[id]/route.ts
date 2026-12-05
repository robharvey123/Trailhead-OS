import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { PackageBody } from '@/lib/retainers/packages'

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const parsed = PackageBody.partial().safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid package' }, { status: 400 })
  const patch: Record<string, unknown> = { ...parsed.data }
  if ('description' in patch) patch.description = parsed.data.description || null
  const { data, error } = await auth.supabase.from('service_packages').update(patch).eq('id', id).select('*').maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Package not found' }, { status: 404 })
  return NextResponse.json({ package: data })
}

/** Packages are retired, not deleted: quotes and retainers keep pointing at them. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const { error } = await auth.supabase.from('service_packages').update({ active: false }).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
