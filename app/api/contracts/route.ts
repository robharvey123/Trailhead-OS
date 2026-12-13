import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { getTemplate, logContractEvent } from '@/lib/contracts/data'
import { StandaloneInputsBody, toStoredInputs } from '@/lib/contracts/standalone'

export const runtime = 'nodejs'

/** Create a standalone agreement as a draft. */
export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const parsed = StandaloneInputsBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  const body = parsed.data

  const template = await getTemplate(body.template_id, auth.supabase)
  if (!template) return NextResponse.json({ error: 'Template not found' }, { status: 404 })

  const { data, error } = await auth.supabase
    .from('contracts')
    .insert({
      status: 'draft',
      title: template.title,
      template_id: template.id,
      template_slug: template.slug,
      account_id: body.account_id ?? null,
      contact_id: body.contact_id ?? null,
      engagement_id: body.engagement_id ?? null,
      retainer_id: body.retainer_id ?? null,
      inputs: toStoredInputs(body),
      created_by: auth.user.id,
    })
    .select('id')
    .single()
  if (error || !data) return NextResponse.json({ error: error?.message ?? 'Could not create the agreement' }, { status: 500 })
  await logContractEvent(data.id as string, 'created', { template: template.slug })
  return NextResponse.json({ ok: true, id: data.id }, { status: 201 })
}
