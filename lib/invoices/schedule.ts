// Pure reminder scheduling and copy. No IO, so it is unit tested.
import type { Invoice, InvoiceReminderStage } from '@/lib/types'

export function formatInvoiceDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' })
}

export type AutoStage = Exclude<InvoiceReminderStage, 'manual'>

/**
 * Each automatic reminder fires inside a short window, so a missed cron run
 * still catches it, but an old invoice switched on later never gets a burst
 * of catch-up emails. Days are relative to the due date.
 */
export const REMINDER_WINDOWS: Array<{ stage: AutoStage; from: number; to: number }> = [
  { stage: 'pre_due', from: -3, to: -1 },
  { stage: 'due', from: 0, to: 2 },
  { stage: 'overdue_7', from: 7, to: 10 },
  { stage: 'overdue_14', from: 14, to: 17 },
  { stage: 'overdue_30', from: 30, to: 33 },
]

export const STAGE_LABEL: Record<InvoiceReminderStage, string> = {
  pre_due: '3 days before due',
  due: 'On the due date',
  overdue_7: '7 days overdue',
  overdue_14: '14 days overdue',
  overdue_30: '30 days overdue',
  manual: 'Sent by hand',
}

/** Whole days from a to b (YYYY-MM-DD), DST-proof. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b.slice(0, 10)}T12:00:00Z`) - Date.parse(`${a.slice(0, 10)}T12:00:00Z`)) / 86400000)
}

/** Today in London as YYYY-MM-DD. */
export function londonDate(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' })
}

/**
 * Which automatic reminder is due today, if any. Skips a stage already sent,
 * and holds off when the client heard from us in the last two days (the
 * invoice itself, or any reminder including a manual one).
 */
export function reminderStageFor(input: {
  today: string
  dueDate: string | null
  sentStages: ReadonlySet<string>
  lastContact: string | null
}): AutoStage | null {
  if (!input.dueDate) return null
  if (input.lastContact && daysBetween(input.lastContact, input.today) < 2) return null
  const offset = daysBetween(input.dueDate, input.today)
  const window = REMINDER_WINDOWS.find((w) => offset >= w.from && offset <= w.to)
  if (!window || input.sentStages.has(window.stage)) return null
  return window.stage
}

/** The next reminder date for display on the invoice page. */
export function nextReminder(dueDate: string | null, today: string, sentStages: ReadonlySet<string>): { stage: AutoStage; date: string } | null {
  if (!dueDate) return null
  for (const w of REMINDER_WINDOWS) {
    if (sentStages.has(w.stage)) continue
    const offsetToday = daysBetween(dueDate, today)
    if (offsetToday > w.to) continue
    const day = Math.max(w.from, offsetToday)
    const d = new Date(`${dueDate}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + day)
    return { stage: w.stage, date: d.toISOString().slice(0, 10) }
  }
  return null
}

/** Subject and message for a reminder. Short, polite, firmer as it ages. */
export function reminderCopy(stage: InvoiceReminderStage, invoice: Pick<Invoice, 'invoice_number' | 'due_date'>, balance: string, sender = 'Rob'): { subject: string; message: string } {
  const due = formatInvoiceDate(invoice.due_date)
  const n = invoice.invoice_number
  switch (stage) {
    case 'pre_due':
      return {
        subject: `Invoice ${n} is due on ${due}`,
        message: `Hi,\n\nA quick heads-up that invoice ${n} for ${balance} is due on ${due}. You can view and pay it online using the button below.\n\nThanks,\n${sender}`,
      }
    case 'due':
      return {
        subject: `Invoice ${n} is due today`,
        message: `Hi,\n\nInvoice ${n} for ${balance} is due today. You can pay it online by card or bank transfer using the button below.\n\nIf it's already on its way, thank you and please ignore this.\n\nThanks,\n${sender}`,
      }
    case 'overdue_7':
      return {
        subject: `Reminder: invoice ${n} is overdue`,
        message: `Hi,\n\nInvoice ${n} for ${balance} was due on ${due} and is now a week overdue. You can pay it online in under a minute using the button below.\n\nIf you've already paid, thank you and please ignore this.\n\nThanks,\n${sender}`,
      }
    case 'overdue_14':
      return {
        subject: `Second reminder: invoice ${n} is two weeks overdue`,
        message: `Hi,\n\nInvoice ${n} for ${balance} was due on ${due} and is now two weeks overdue. Could you let me know if anything is holding it up? Otherwise you can pay online using the button below.\n\nThanks,\n${sender}`,
      }
    case 'overdue_30':
      return {
        subject: `Final reminder: invoice ${n} is 30 days overdue`,
        message: `Hi,\n\nInvoice ${n} for ${balance} was due on ${due} and is now 30 days overdue. Please arrange payment this week, or reply to let me know when I can expect it.\n\nYou can pay online using the button below.\n\nThanks,\n${sender}`,
      }
    default:
      return {
        subject: `Reminder: invoice ${n}`,
        message: `Hi,\n\nA reminder that invoice ${n} for ${balance} is outstanding${due ? ` (due ${due})` : ''}. You can view and pay it online using the button below.\n\nThanks,\n${sender}`,
      }
  }
}

