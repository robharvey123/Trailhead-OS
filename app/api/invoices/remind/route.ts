import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { loadInvoiceBundle } from '@/lib/invoices/bundle'
import { sendInvoiceEmail } from '@/lib/invoices/emails'
import { reminderCopy } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import type { Invoice } from '@/lib/types'

const Body = z.object({ ids: z.array(z.string().uuid()).min(1).max(50) })

/**
 * Bulk "Send reminder" from the invoice list. Each invoice gets the standard
 * reminder email (View and pay button, bank details, PDF) to the addresses it
 * was last sent to. Drafts, cancelled, settled and address-less invoices are
 * skipped and reported back.
 */
export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })

  const client = auth.supabase as unknown as SupabaseClient
  const { data, error } = await client.from('invoices').select('*').in('id', parsed.data.ids).is('deleted_at', null)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const sent: string[] = []
  const skipped: Array<{ number: string; reason: string }> = []
  for (const invoice of (data ?? []) as Invoice[]) {
    if (invoice.status === 'draft' || invoice.status === 'cancelled') {
      skipped.push({ number: invoice.invoice_number, reason: `it is ${invoice.status}` })
      continue
    }
    try {
      const bundle = await loadInvoiceBundle(invoice, client)
      if (bundle.balance <= 0.005) {
        skipped.push({ number: invoice.invoice_number, reason: 'it is paid' })
        continue
      }
      const recipients = (invoice.sent_to ?? []).length > 0
        ? invoice.sent_to!
        : [invoice.bill_to_email ?? bundle.contact?.email].filter((e): e is string => Boolean(e))
      if (recipients.length === 0) {
        skipped.push({ number: invoice.invoice_number, reason: 'no email address' })
        continue
      }
      const copy = reminderCopy('manual', invoice, formatMoney(bundle.balance, invoice.currency ?? 'GBP'))
      await sendInvoiceEmail({ invoiceId: invoice.id, recipients, subject: copy.subject, message: copy.message, purpose: 'reminder', client })
      sent.push(invoice.invoice_number)
    } catch (err) {
      skipped.push({ number: invoice.invoice_number, reason: err instanceof Error ? err.message : 'failed' })
    }
  }
  return NextResponse.json({ sent, skipped })
}
