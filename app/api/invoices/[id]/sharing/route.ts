import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { ensureInvoiceLink, revokeInvoiceLink, setAutoReminders } from '@/lib/invoices/links'

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('link') }),
  z.object({ action: z.literal('regenerate') }),
  z.object({ action: z.literal('revoke') }),
  z.object({ action: z.literal('reminders'), enabled: z.boolean() }),
])

/**
 * The client invoice link and the reminders switch, from the invoice page.
 * The session must be able to read the invoice through RLS before the
 * service-role writes in lib/invoices/links.ts run.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response

  const { id } = await params
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })

  const { data: visible } = await auth.supabase.from('invoices').select('id').eq('id', id).is('deleted_at', null).maybeSingle()
  if (!visible) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })

  try {
    switch (parsed.data.action) {
      case 'link':
      case 'regenerate': {
        const result = await ensureInvoiceLink(id, { regenerate: parsed.data.action === 'regenerate' })
        if (!result.ok) return NextResponse.json({ error: result.error }, { status: 422 })
        return NextResponse.json({ url: result.url, already: result.already })
      }
      case 'revoke':
        return NextResponse.json(await revokeInvoiceLink(id))
      case 'reminders':
        await setAutoReminders(id, parsed.data.enabled)
        return NextResponse.json({ enabled: parsed.data.enabled })
    }
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Something went wrong.' }, { status: 500 })
  }
}
