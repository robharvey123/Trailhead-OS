import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { PackageBody, listPackages } from '@/lib/retainers/packages'

export async function GET() {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  return NextResponse.json({ packages: await listPackages(auth.supabase) })
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const parsed = PackageBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid package' }, { status: 400 })
  const { data, error } = await auth.supabase
    .from('service_packages')
    .insert({ ...parsed.data, description: parsed.data.description || null })
    .select('*')
    .single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ package: data }, { status: 201 })
}
