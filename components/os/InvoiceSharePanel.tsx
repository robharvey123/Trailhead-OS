'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import RecordEmailDialog from './RecordEmailDialog'
import ConfirmDialog from './ConfirmDialog'
import { formatMoney } from '@/lib/money'
import { STAGE_LABEL, formatInvoiceDate, londonDate, nextReminder, reminderCopy } from '@/lib/invoices/schedule'
import type { Invoice, InvoiceEvent, InvoicePayment } from '@/lib/types'

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
}

/** UK mobile to wa.me digits: 07… becomes 447…. Anything unclear returns null (WhatsApp then asks who). */
function waDigits(phone: string | null | undefined): string | null {
  if (!phone) return null
  let d = phone.replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = `44${d.slice(1)}`
  return /^\d{10,15}$/.test(d) ? d : null
}

type ActivityItem = { at: string; text: string }

function eventText(e: InvoiceEvent): string | null {
  const recipients = Array.isArray(e.meta?.recipients) ? (e.meta.recipients as string[]).join(', ') : null
  switch (e.type) {
    case 'sent':
      return `Emailed${recipients ? ` to ${recipients}` : ''}`
    case 'reminder':
      return `Reminder sent (${STAGE_LABEL[e.stage ?? 'manual'] ?? 'by hand'})${recipients ? ` to ${recipients}` : ''}`
    case 'viewed':
      return 'Client opened the invoice'
    case 'card_checkout':
      return 'Client started a card payment'
    case 'paypal_checkout':
      return 'Client started a PayPal payment'
    case 'stripe_checkout':
      return e.meta?.live === false ? 'Test card payment started (Stripe test mode)' : 'Client started a card payment'
    case 'paid':
      return e.meta?.provider === 'paypal' ? 'Paid through PayPal' : e.meta?.provider === 'stripe' ? 'Paid by card through Stripe' : null
    case 'published':
      return e.meta?.regenerated ? 'New client link created' : 'Client link created'
    case 'revoked':
      return 'Client link turned off'
    case 'revised': {
      const rev = typeof e.meta?.revision === 'number' ? ` to rev ${e.meta.revision}` : ''
      const was = Number(e.meta?.previous_total)
      const now = Number(e.meta?.total)
      const money = Number.isFinite(was) && Number.isFinite(now) && Math.abs(was - now) > 0.005 ? `, total ${now.toFixed(2)} (was ${was.toFixed(2)})` : ''
      return `Revised${rev}${money}`
    }
    default:
      return null
  }
}

export default function InvoiceSharePanel({
  invoice,
  events,
  payments,
  balance,
  recipient,
  phone,
  linkUrl,
  hideReminder = false,
}: {
  invoice: Invoice
  events: InvoiceEvent[]
  payments: InvoicePayment[]
  balance: number
  recipient: string | null
  phone: string | null
  /** Absolute client link, built on the server. Null when there is none. */
  linkUrl: string | null
  /** The invoice page has Send reminder in its header. */
  hideReminder?: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [revokeOpen, setRevokeOpen] = useState(false)
  const [reminders, setReminders] = useState(Boolean(invoice.auto_reminders))
  const currency = invoice.currency ?? 'GBP'
  const settled = balance <= 0.005
  const hasLink = Boolean(linkUrl || url)
  const liveUrl = url ?? linkUrl

  const sentStages = useMemo(() => new Set(events.filter((e) => e.type === 'reminder').map((e) => e.stage ?? '')), [events])
  const next = reminders && !settled && hasLink ? nextReminder(invoice.due_date, londonDate(), sentStages) : null
  const manual = reminderCopy('manual', invoice, formatMoney(balance, currency))

  const activity: ActivityItem[] = useMemo(() => {
    const items: ActivityItem[] = []
    // Views are summarised in the header line; only the first one is listed.
    const views = events.filter((e) => e.type === 'viewed')
    for (const e of events) {
      if (e.type === 'viewed' && e !== views[views.length - 1]) continue
      const text = eventText(e)
      if (text) items.push({ at: e.created_at, text: e.type === 'viewed' ? 'Client first opened the invoice' : text })
    }
    for (const p of payments) {
      items.push({
        at: `${p.paid_on}T12:00:00Z`,
        text: `Payment of ${formatMoney(p.amount, p.currency ?? currency)} received${p.method ? ` (${p.method.replace('_', ' ')})` : ''}`,
      })
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10)
  }, [events, payments, currency])

  async function call(body: Record<string, unknown>, key: string): Promise<{ url?: string } | null> {
    setBusy(key)
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/sharing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; url?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Something went wrong')
        return null
      }
      return data
    } finally {
      setBusy(null)
    }
  }

  async function getLink(): Promise<string | null> {
    if (liveUrl) return liveUrl
    const data = await call({ action: 'link' }, 'link')
    if (!data?.url) return null
    setUrl(data.url)
    router.refresh()
    return data.url
  }

  async function copyLink() {
    const link = await getLink()
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      toast.success(invoice.status === 'draft' ? 'Link copied. The invoice is now marked as sent.' : 'Invoice link copied')
    } catch {
      toast.error('Could not copy. The link is shown in the panel.')
    }
  }

  async function whatsApp() {
    const link = await getLink()
    if (!link) return
    const text = `Hi, here is invoice ${invoice.invoice_number} for ${formatMoney(balance, currency)}. You can view and pay it here: ${link}`
    const digits = waDigits(phone)
    window.open(`https://wa.me/${digits ?? ''}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer')
  }

  async function toggleReminders(enabled: boolean) {
    const ok = await call({ action: 'reminders', enabled }, 'reminders')
    if (ok) {
      setReminders(enabled)
      toast.success(enabled ? 'Automatic reminders on' : 'Automatic reminders off')
      router.refresh()
    }
  }

  async function regenerate() {
    const data = await call({ action: 'regenerate' }, 'regenerate')
    if (data?.url) {
      setUrl(data.url)
      toast.success('New link created. The old one no longer works.')
      router.refresh()
    }
  }

  async function revoke() {
    const data = await call({ action: 'revoke' }, 'revoke')
    setRevokeOpen(false)
    if (data) {
      setUrl(null)
      toast.success('Client link turned off')
      router.refresh()
    }
  }

  const views = invoice.view_count ?? 0
  const seenLine = !hasLink
    ? 'No client link yet. Sending the invoice creates one.'
    : views > 0 && invoice.last_viewed_at
      ? `Opened ${views} time${views === 1 ? '' : 's'}, last ${when(invoice.last_viewed_at)}`
      : 'Not opened yet'

  return (
    <div className="os-card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-[color:var(--text)]">Online invoice</h2>
        {views > 0 ? (
          <span className="rounded-chip bg-[var(--accent-dim)] px-3 py-1 text-xs font-semibold text-[color:var(--accent-strong)]">Viewed</span>
        ) : null}
      </div>
      <p className="mt-2 text-sm text-[color:var(--text-2)]">{seenLine}</p>

      {liveUrl ? (
        <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="mt-3 block break-all rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[color:var(--text-2)] hover:text-[color:var(--text)]">
          {liveUrl}
        </a>
      ) : null}

      {invoice.status !== 'cancelled' ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => void copyLink()} disabled={busy !== null} className="btn btn-ghost btn-sm">
            {busy === 'link' ? 'Creating...' : 'Copy link'}
          </button>
          <button type="button" onClick={() => void whatsApp()} disabled={busy !== null} className="btn btn-ghost btn-sm">
            WhatsApp
          </button>
          {liveUrl ? (
            <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
              Client view
            </a>
          ) : null}
          {!settled && invoice.status !== 'draft' && !hideReminder ? (
            <RecordEmailDialog
              kind="invoice"
              recordId={invoice.id}
              purpose="reminder"
              buttonLabel="Send reminder"
              dialogTitle={`Remind about ${invoice.invoice_number}`}
              hint="The email carries a View and pay button, your bank details and the PDF."
              defaultRecipient={(invoice.sent_to ?? []).join(', ') || recipient}
              defaultSubject={manual.subject}
              defaultMessage={manual.message}
              submitLabel="Send reminder"
              buttonClassName="btn btn-ghost btn-sm"
              onSent={() => router.refresh()}
            />
          ) : null}
        </div>
      ) : null}

      {!settled && invoice.status !== 'cancelled' ? (
        <div className="mt-5 border-t border-[color:var(--border)] pt-4">
          <label className="flex items-start justify-between gap-4 text-sm">
            <span>
              <span className="font-medium text-[color:var(--text)]">Automatic reminders</span>
              <span className="mt-1 block text-xs text-[color:var(--text-3)]">
                {!invoice.due_date
                  ? 'Set a due date to schedule reminders.'
                  : reminders
                    ? next
                      ? `Next: ${STAGE_LABEL[next.stage].toLowerCase()}, ${formatInvoiceDate(next.date)}.`
                      : hasLink
                        ? 'All reminders sent.'
                        : 'Start once the invoice is sent.'
                    : 'Off. Turn on to chase politely until paid.'}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label="Automatic reminders"
              checked={reminders}
              disabled={busy !== null}
              onChange={(e) => void toggleReminders(e.target.checked)}
              className="mt-1 h-4 w-4"
            />
          </label>
        </div>
      ) : null}

      {activity.length > 0 ? (
        <div className="mt-5 border-t border-[color:var(--border)] pt-4">
          <p className="os-label">Activity</p>
          <ul className="mt-3 space-y-2 text-sm">
            {activity.map((item, i) => (
              <li key={`${item.at}-${i}`} className="flex justify-between gap-3">
                <span className="text-[color:var(--text-2)]">{item.text}</span>
                <span className="shrink-0 text-xs text-[color:var(--text-3)]">{when(item.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {liveUrl ? (
        <div className="mt-4 flex gap-3 text-xs">
          <button type="button" onClick={() => void regenerate()} disabled={busy !== null} className="text-[color:var(--text-3)] underline underline-offset-2 hover:text-[color:var(--text)]">
            New link
          </button>
          <button type="button" onClick={() => setRevokeOpen(true)} disabled={busy !== null} className="text-[color:var(--text-3)] underline underline-offset-2 hover:text-[color:var(--red-strong)]">
            Turn off link
          </button>
        </div>
      ) : null}

      <ConfirmDialog
        open={revokeOpen}
        onOpenChange={setRevokeOpen}
        title="Turn off the client link?"
        description="The link in emails and the PDF stops working. Sending the invoice again creates a new one."
        confirmLabel="Turn off link"
        onConfirm={() => void revoke()}
        loading={busy === 'revoke'}
        variant="warning"
      />
    </div>
  )
}
