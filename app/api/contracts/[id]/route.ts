import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getTemplate, loadContract } from '@/lib/contracts/data'
import { StandaloneInputsBody, toStoredInputs } from '@/lib/contracts/standalone'

export const runtime = 'nodejs'

/** Edit a draft agreement. Issued and signed agreements are fixed. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const existing = await loadContract(id, auth.supabase).catch(() => null)
  if (!existing) return NextResponse.json({ error: 'Agreement not found' }, { status: 404 })
  if (existing.status !== 'draft') return NextResponse.json({ error: 'Only a draft can be edited. Void it and start a new one.' }, { status: 409 })

  const parsed = StandaloneInputsBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  const body = parsed.data
  const template = await getTemplate(body.template_id, auth.supabase)
  if (!template) return NextResponse.json({ error: 'Template not found' }, { status: 404 })

  const { error } = await auth.supabase
    .from('contracts')
    .update({
      title: template.title,
      template_id: template.id,
      template_slug: template.slug,
      account_id: body.account_id ?? null,
      contact_id: body.contact_id ?? null,
      engagement_id: body.engagement_id ?? null,
      retainer_id: body.retainer_id ?? null,
      inputs: toStoredInputs(body),
    })
    .eq('id', id)
    .eq('status', 'draft')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

/** Delete a draft. Anything issued or signed is voided instead, so its record stays. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const existing = await loadContract(id, auth.supabase).catch(() => null)
  if (!existing) return NextResponse.json({ error: 'Agreement not found' }, { status: 404 })
  if (existing.status !== 'draft') return NextResponse.json({ error: 'Only a draft can be deleted. Void it instead.' }, { status: 409 })
  const { error } = await auth.supabase.from('contracts').update({ deleted_at: new Date().toISOString() }).eq('id', id).eq('status', 'draft')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
