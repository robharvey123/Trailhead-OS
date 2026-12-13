import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { loadContract } from '@/lib/contracts/data'
import { emailSigningLink, issueContract } from '@/lib/contracts/issue'

export const runtime = 'nodejs'

const Body = z.object({
  /** Issue (if still a draft) and email the signing link to the client. */
  email: z.boolean().default(false),
  message: z.string().max(4000).nullable().optional(),
})

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  // RLS check with the caller's own client before any service-role write.
  const contract = await loadContract(id, auth.supabase).catch(() => null)
  if (!contract) return NextResponse.json({ error: 'Agreement not found' }, { status: 404 })

  const parsed = Body.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  let url: string | null = null
  if (contract.status === 'draft') {
    const issued = await issueContract(id)
    if (!issued.ok) return NextResponse.json({ error: issued.error }, { status: issued.status })
    url = issued.url
  } else if (contract.status !== 'issued') {
    return NextResponse.json({ error: 'This agreement is already signed or void.' }, { status: 409 })
  }

  if (parsed.data.email) {
    const sent = await emailSigningLink(id, parsed.data.message ?? null)
    if (!sent.ok) return NextResponse.json({ error: sent.error ?? 'Email failed', issued: true }, { status: 502 })
  }
  return NextResponse.json({ ok: true, url })
}
