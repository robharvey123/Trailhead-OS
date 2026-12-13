import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { TermsBody } from '@/lib/contracts/terms-body'
import { canReadQuote } from '@/lib/quotes/os-access'

export const runtime = 'nodejs'

const Body = z.object({
  template_id: z.string().uuid().nullable(),
  terms: TermsBody.default({}),
})

/** Attach (or remove) the service agreement a proposal carries, with its term overrides. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  if (!(await canReadQuote(auth.supabase, id))) return NextResponse.json({ error: 'Quote not found' }, { status: 404 })

  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })

  const { data: quote } = await auth.supabase.from('quotes').select('status').eq('id', id).maybeSingle()
  const status = (quote as { status: string } | null)?.status
  if (status && !['draft', 'review', 'sent'].includes(status)) {
    return NextResponse.json({ error: 'The agreement is fixed once a quote is accepted or closed.' }, { status: 409 })
  }

  const { error } = await auth.supabase
    .from('quotes')
    .update({ contract_template_id: parsed.data.template_id, contract_terms: parsed.data.template_id ? parsed.data.terms : {} })
    .eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
