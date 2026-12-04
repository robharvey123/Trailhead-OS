import { supabaseService } from '@/lib/supabase/service'
import { loadInvoiceBundle } from '@/lib/invoices/bundle'
import { sendInvoiceEmail } from '@/lib/invoices/emails'
import { londonDate, reminderCopy, reminderStageFor, type AutoStage } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import type { Invoice } from '@/lib/types'


export type ReminderRunResult = { sent: Array<{ invoice: string; stage: AutoStage }>; errors: string[] }

/**
 * Daily: email the client for every invoice with reminders on, a live link,
 * a balance due and a stage due today. The stage is claimed in invoice_events
 * first (unique per invoice and stage), so two runs can never double-send; a
 * failed send releases the claim so tomorrow's run retries.
 */
export async function runInvoiceReminders(today: string = londonDate()): Promise<ReminderRunResult> {
  const result: ReminderRunResult = { sent: [], errors: [] }
  const { data, error } = await supabaseService
    .from('invoices')
    .select('*')
    .eq('auto_reminders', true)
    .in('status', ['sent', 'overdue', 'part_paid'])
    .not('public_token', 'is', null)
    .not('due_date', 'is', null)
    .is('deleted_at', null)
  if (error) {
    result.errors.push(error.message)
    return result
  }

  for (const invoice of (data ?? []) as Invoice[]) {
    try {
      const { data: events } = await supabaseService
        .from('invoice_events')
        .select('stage, created_at')
        .eq('invoice_id', invoice.id)
        .eq('type', 'reminder')
      const sentStages = new Set((events ?? []).map((e: { stage: string | null }) => e.stage ?? ''))
      const lastContact = [invoice.sent_at, invoice.last_reminder_at].filter(Boolean).sort().pop() ?? null
      const stage = reminderStageFor({ today, dueDate: invoice.due_date, sentStages, lastContact })
      if (!stage) continue

      const bundle = await loadInvoiceBundle(invoice, supabaseService)
      if (bundle.balance <= 0.005) continue
      const recipients = (invoice.sent_to ?? []).length > 0
        ? invoice.sent_to!
        : [invoice.bill_to_email ?? bundle.contact?.email].filter((e): e is string => Boolean(e))
      if (recipients.length === 0) {
        result.errors.push(`${invoice.invoice_number}: no email address to remind`)
        continue
      }

      const { data: claim, error: claimError } = await supabaseService
        .from('invoice_events')
        .insert({ invoice_id: invoice.id, type: 'reminder', stage, meta: { recipients, automatic: true } })
        .select('id')
        .single()
      if (claimError) {
        if (claimError.code !== '23505') result.errors.push(`${invoice.invoice_number}: ${claimError.message}`)
        continue
      }

      const copy = reminderCopy(stage, invoice, formatMoney(bundle.balance, invoice.currency ?? 'GBP'))
      try {
        await sendInvoiceEmail({
          invoiceId: invoice.id,
          recipients,
          subject: copy.subject,
          message: copy.message,
          purpose: 'reminder',
          stage,
          client: supabaseService,
        })
        result.sent.push({ invoice: invoice.invoice_number, stage })
      } catch (err) {
        await supabaseService.from('invoice_events').delete().eq('id', (claim as { id: string }).id)
        throw err
      }
    } catch (err) {
      result.errors.push(`${invoice.invoice_number}: ${err instanceof Error ? err.message : 'reminder failed'}`)
    }
  }
  return result
}
