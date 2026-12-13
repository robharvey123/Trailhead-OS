import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { replaceRetainerLines } from '@/lib/retainers/data'
import { resolveRetainerLinks } from '@/lib/retainers/links'
import { RetainerBody } from '@/lib/retainers/packages'
import { firstBillingDate } from '@/lib/retainers/schedule'

/** Edit a retainer. Changing the billing day or start moves the next invoice date. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const parsed = RetainerBody.partial().safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid retainer' }, { status: 400 })

  const { data: current } = await auth.supabase
    .from('retainers')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (!current) return NextResponse.json({ error: 'Retainer not found' }, { status: 404 })

  const { lines, engagement_id, project_id, ...fields } = parsed.data
  const patch: Record<string, unknown> = { ...fields }
  // Links: only touched when sent and different, so edits still save before the link SQL is run.
  let engagementChanged = false
  if (engagement_id !== undefined || project_id !== undefined) {
    const links = await resolveRetainerLinks(auth.supabase, {
      engagement_id: engagement_id !== undefined ? engagement_id : ((current.engagement_id as string | null | undefined) ?? null),
      project_id: project_id !== undefined ? project_id : ((current.project_id as string | null | undefined) ?? null),
    })
    if (links.engagement_id !== ((current.engagement_id as string | null | undefined) ?? null)) {
      patch.engagement_id = links.engagement_id
      engagementChanged = true
    }
    if (links.project_id !== ((current.project_id as string | null | undefined) ?? null)) patch.project_id = links.project_id
  }
  if ('notes' in patch) patch.notes = fields.notes || null
  if ('end_date' in patch) patch.end_date = fields.end_date || null
  const dayChanged = fields.billing_day !== undefined && fields.billing_day !== current.billing_day
  const startChanged = fields.start_date !== undefined && fields.start_date !== current.start_date
  if (dayChanged || startChanged) {
    // Never go back before the next date already due, so a month is not billed twice.
    const today = new Date().toISOString().slice(0, 10)
    const base = [fields.start_date ?? (current.start_date as string), today].sort()[1]
    const from = current.last_invoiced_at && current.next_invoice_date && (current.next_invoice_date as string) > base ? (current.next_invoice_date as string) : base
    patch.next_invoice_date = firstBillingDate(from, fields.billing_day ?? (current.billing_day as number))
  }

  if (Object.keys(patch).length > 0) {
    const { error } = await auth.supabase.from('retainers').update(patch).eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (engagementChanged) {
    // Invoices this retainer already raised move with it (ones filed on another engagement by hand stay put).
    const previous = (current.engagement_id as string | null | undefined) ?? null
    let move = auth.supabase.from('invoices').update({ engagement_id: patch.engagement_id }).eq('retainer_id', id)
    move = previous ? move.or(`engagement_id.is.null,engagement_id.eq.${previous}`) : move.is('engagement_id', null)
    const { error } = await move
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (lines) await replaceRetainerLines(id, lines)
  return NextResponse.json({ ok: true })
}
