import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { cancelMandate, gocardlessConfigured } from '@/lib/gocardless/client'
import { londonDate } from '@/lib/invoices/schedule'
import { collectInvoice, raiseRetainerInvoice, sendRetainerInvoice } from '@/lib/retainers/billing'
import { directDebitUrl, ensureRetainerToken, loadRetainer } from '@/lib/retainers/data'
import { sendDirectDebitSetupEmail } from '@/lib/retainers/emails'
import { addMonth } from '@/lib/retainers/schedule'
import { syncMandate } from '@/lib/retainers/sync'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('raise_now') }),
  z.object({ action: z.literal('collect'), invoice_id: z.string().uuid() }),
  z.object({ action: z.literal('setup_link') }),
  z.object({ action: z.literal('email_setup_link'), to: z.string().trim().email().optional() }),
  z.object({ action: z.literal('set_email'), email: z.string().trim().toLowerCase().email() }),
  z.object({ action: z.literal('refresh_mandate') }),
  z.object({ action: z.literal('pause') }),
  z.object({ action: z.literal('resume') }),
  z.object({ action: z.literal('cancel'), cancel_mandate: z.boolean().default(true) }),
])

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })

  // The session must be able to see the retainer (RLS); the work then runs with the service client.
  const { data: visible } = await auth.supabase.from('retainers').select('id').eq('id', id).maybeSingle()
  if (!visible) return NextResponse.json({ error: 'Retainer not found' }, { status: 404 })
  const retainer = await loadRetainer(id)
  if (!retainer) return NextResponse.json({ error: 'Retainer not found' }, { status: 404 })

  try {
    const body = parsed.data
    switch (body.action) {
      case 'raise_now': {
        if (retainer.status === 'cancelled') return NextResponse.json({ error: 'This retainer is cancelled.' }, { status: 409 })
        if (!retainer.next_invoice_date) return NextResponse.json({ error: 'No next invoice date set.' }, { status: 409 })
        const billingDate = retainer.next_invoice_date
        const { invoiceId, created } = await raiseRetainerInvoice(retainer, billingDate, londonDate())
        await supabaseService
          .from('retainers')
          .update({ next_invoice_date: addMonth(billingDate), last_invoiced_at: new Date().toISOString() })
          .eq('id', id)
        const sent = created && retainer.auto_send ? await sendRetainerInvoice(retainer, invoiceId) : false
        return NextResponse.json({ invoice_id: invoiceId, created, sent })
      }
      case 'collect': {
        const { data: inv } = await supabaseService.from('invoices').select('retainer_id').eq('id', body.invoice_id).maybeSingle()
        if (inv?.retainer_id !== id) return NextResponse.json({ error: 'That invoice is not on this retainer.' }, { status: 400 })
        const res = await collectInvoice(body.invoice_id)
        if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 })
        return NextResponse.json(res)
      }
      case 'setup_link':
        return NextResponse.json({ url: directDebitUrl(await ensureRetainerToken(id)) })
      case 'email_setup_link':
        return NextResponse.json({ sent_to: await sendDirectDebitSetupEmail(retainer, body.to) })
      case 'set_email': {
        // The retainer keeps its own billing email; a linked contact with no
        // email gets it too, so invoices and other emails can use it.
        const { error } = await supabaseService.from('retainers').update({ signer_email: body.email }).eq('id', id)
        if (error) throw new Error(error.message)
        let savedToContact = false
        if (retainer.contact_id) {
          const { data: contact } = await supabaseService.from('contacts').select('email').eq('id', retainer.contact_id).maybeSingle()
          if (contact && !(contact.email as string | null)?.trim()) {
            const { error: contactError } = await supabaseService.from('contacts').update({ email: body.email }).eq('id', retainer.contact_id)
            savedToContact = !contactError
          }
        }
        return NextResponse.json({ email: body.email, saved_to_contact: savedToContact })
      }
      case 'refresh_mandate':
        if (!retainer.gocardless_mandate_id) return NextResponse.json({ error: 'No mandate yet.' }, { status: 409 })
        await syncMandate(retainer.gocardless_mandate_id)
        return NextResponse.json({ ok: true })
      case 'pause':
        await supabaseService.from('retainers').update({ status: 'paused' }).eq('id', id).neq('status', 'cancelled')
        return NextResponse.json({ ok: true })
      case 'resume': {
        // Skip the months that passed while paused.
        let next = retainer.next_invoice_date
        const today = londonDate()
        while (next && next < today) next = addMonth(next)
        await supabaseService.from('retainers').update({ status: 'active', next_invoice_date: next }).eq('id', id).eq('status', 'paused')
        return NextResponse.json({ ok: true })
      }
      case 'cancel': {
        if (body.cancel_mandate && retainer.gocardless_mandate_id && gocardlessConfigured()) {
          await cancelMandate(retainer.gocardless_mandate_id).catch((err: unknown) => console.error('[retainers] mandate cancel failed', err))
        }
        await supabaseService.from('retainers').update({ status: 'cancelled', next_invoice_date: null }).eq('id', id)
        return NextResponse.json({ ok: true })
      }
    }
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Action failed' }, { status: 500 })
  }
}
