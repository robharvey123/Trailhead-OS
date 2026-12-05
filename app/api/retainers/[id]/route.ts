import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { replaceRetainerLines } from '@/lib/retainers/data'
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
    .select('id, billing_day, start_date, next_invoice_date, last_invoiced_at')
    .eq('id', id)
    .maybeSingle()
  if (!current) return NextResponse.json({ error: 'Retainer not found' }, { status: 404 })

  const { lines, ...fields } = parsed.data
  const patch: Record<string, unknown> = { ...fields }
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
  if (lines) await replaceRetainerLines(id, lines)
  return NextResponse.json({ ok: true })
}
