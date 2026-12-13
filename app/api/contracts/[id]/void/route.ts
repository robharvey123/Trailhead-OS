import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { loadContract, logContractEvent } from '@/lib/contracts/data'

export const runtime = 'nodejs'

const Body = z.object({ reason: z.string().trim().max(500).nullable().optional() })

/** Void an issued or signed agreement. The record, PDF and audit trail stay; the signing link stops working. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const contract = await loadContract(id, auth.supabase).catch(() => null)
  if (!contract) return NextResponse.json({ error: 'Agreement not found' }, { status: 404 })
  if (contract.status === 'void') return NextResponse.json({ ok: true })
  if (contract.status === 'draft') return NextResponse.json({ error: 'Delete a draft instead.' }, { status: 409 })

  const parsed = Body.safeParse(await request.json().catch(() => ({})))
  const reason = parsed.success ? (parsed.data.reason ?? null) : null
  const { error } = await auth.supabase
    .from('contracts')
    .update({ status: 'void', voided_at: new Date().toISOString(), void_reason: reason, public_token: null })
    .eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await logContractEvent(id, 'voided', { reason, previous_status: contract.status })
  return NextResponse.json({ ok: true })
}
