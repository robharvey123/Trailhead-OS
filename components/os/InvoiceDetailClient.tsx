'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { getInvoiceBillToDisplay } from '@/lib/invoice-bill-to'
import { calculateTotals, roundMoney, type Account, type Contact, type Invoice, type InvoiceEvent, type InvoicePayment, type InvoiceStatus, type Workstream } from '@/lib/types'
import type { CompanySettings } from '@/lib/company-settings'
import type { InvoiceRow } from '@/lib/invoices/list'
import { formatInvoiceDate, reminderCopy } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import PageHeader from '@/components/ui/PageHeader'
import InvoiceDocument from '@/components/invoice/InvoiceDocument'
import ConfirmDialog from './ConfirmDialog'
import CardPaymentPanel from './CardPaymentPanel'
import InvoicePayments from './InvoicePayments'
import InvoiceSharePanel from './InvoiceSharePanel'
import RecordEmailDialog from './RecordEmailDialog'
import WorkstreamBadge from './WorkstreamBadge'
import { STAGE_PILL } from './invoices/stage'
import { deleteInvoice, sendInvoiceToFreeAgent } from '@/app/(os)/invoicing/[id]/actions'

const SENDER = 'Trailhead Holdings Ltd'

function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  return formatInvoiceDate(iso.slice(0, 10)).replace(/ \d{4}$/, '')
}

function ProgressStrip({ steps }: { steps: Array<{ label: string; at: string | null; done: boolean; tone?: 'red' }> }) {
  return (
    <ol className="os-card grid grid-cols-4 gap-2 px-4 py-4 sm:px-6">
      {steps.map((step, i) => (
        <li key={step.label} className="relative flex flex-col items-start">
          {i > 0 ? (
            <span
              aria-hidden
              className={`absolute right-[calc(100%-6px)] top-[5px] h-0.5 w-[calc(100%-4px)] ${step.done ? 'bg-[var(--accent)]' : 'bg-[var(--border)]'}`}
            />
          ) : null}
          <span
            className={`relative z-10 h-3 w-3 rounded-full border-2 ${
              step.done
                ? step.tone === 'red'
                  ? 'border-[color:var(--red)] bg-[var(--red)]'
                  : 'border-[color:var(--accent)] bg-[var(--accent)]'
                : 'border-[color:var(--border-light)] bg-[var(--bg)]'
            }`}
          />
          <span className={`mt-2 text-xs font-semibold ${step.done ? 'text-[color:var(--text)]' : 'text-[color:var(--text-3)]'}`}>{step.label}</span>
          <span className={`text-xs ${step.tone === 'red' ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--text-3)]'}`}>{step.at ?? ' '}</span>
        </li>
      ))}
    </ol>
  )
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className="text-[color:var(--text-3)]">{label}</dt>
      <dd className="text-right text-[color:var(--text)]">{children}</dd>
    </div>
  )
}

export default function InvoiceDetailClient({
  invoice,
  contact,
  account = null,
  payments = [],
  workstream,
  subscriptionStatus,
  warning,
  isAdmin = false,
  bankAccountLabel = null,
  events = [],
  linkUrl = null,
  row,
  companySettings = null,
  openRecord = false,
  openSend = false,
}: {
  invoice: Invoice
  contact: Contact | null
  account?: Account | null
  payments?: InvoicePayment[]
  workstream: Workstream | null
  subscriptionStatus: string | null
  warning?: string | null
  isAdmin?: boolean
  /** Bank account printed on this invoice's PDF and email. */
  bankAccountLabel?: string | null
  events?: InvoiceEvent[]
  /** Client invoice page URL, when the invoice has a live link. */
  linkUrl?: string | null
  /** List view-model for this invoice: stage, labels and due note. */
  row: InvoiceRow
  companySettings?: CompanySettings | null
  /** Open Record payment on load (from the list's menu). */
  openRecord?: boolean
  /** Open the send dialog on load (from Save and send on the form). */
  openSend?: boolean
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [updatingStatus, setUpdatingStatus] = useState<InvoiceStatus | null>(null)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [faUrl, setFaUrl] = useState<string | null>(invoice.freeagent_invoice_url ?? null)
  const [faPending, startFa] = useTransition()
  const [menuOpen, setMenuOpen] = useState(false)
  const [resendOpen, setResendOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(openSend && invoice.status === 'draft')
  const [copying, setCopying] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const [paymentLink, setPaymentLink] = useState(invoice.stripe_payment_link ?? '')
  const [subscriptionState, setSubscriptionState] = useState({
    isRecurring: invoice.is_recurring ?? false,
    interval: invoice.recurring_interval ?? null,
    status: subscriptionStatus,
  })
  const [paymentLoading, setPaymentLoading] = useState(false)
  const [showRecurringModal, setShowRecurringModal] = useState(false)
  const [recurringInterval, setRecurringInterval] = useState<'month' | 'year'>(invoice.recurring_interval ?? 'month')
  const [subscriptionLoading, setSubscriptionLoading] = useState(false)
  const paidToastShownRef = useRef(false)
  const [recordPaymentOpen, setRecordPaymentOpen] = useState(openRecord && (row.stage === 'awaiting' || row.stage === 'overdue'))

  const currency = invoice.currency ?? 'GBP'
  const totals = calculateTotals(invoice.line_items, invoice.vat_rate)
  const billTo = getInvoiceBillToDisplay(invoice, contact, account)
  const amountPaid = roundMoney(payments.reduce((sum, p) => sum + p.amount, 0))
  const balance = Math.max(roundMoney(totals.total - amountPaid), 0)
  const stage = row.stage
  const owed = stage === 'awaiting' || stage === 'overdue'
  const recipient = (invoice.sent_to ?? []).join(', ') || billTo.bill_to_email || contact?.email || null
  const manual = reminderCopy('manual', invoice, formatMoney(balance, currency))
  const lastPaidOn = payments.reduce<string | null>((m, p) => (!m || p.paid_on > m ? p.paid_on : m), null)

  useEffect(() => {
    if (searchParams.get('paid') === 'true' && !paidToastShownRef.current) {
      paidToastShownRef.current = true
      toast.success('Payment confirmed by Stripe')
    }
  }, [searchParams])

  // Drop ?record=1 / ?send=1 once used so a refresh does not reopen the dialog.
  useEffect(() => {
    if (openRecord || openSend) window.history.replaceState(null, '', `/invoicing/${invoice.id}`)
  }, [openRecord, openSend, invoice.id])

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  function sendToFreeAgent() {
    setMenuOpen(false)
    startFa(async () => {
      const res = await sendInvoiceToFreeAgent(invoice.id)
      if (res.error) toast.error(res.error)
      else {
        setFaUrl(res.url ?? null)
        toast.success('Sent to FreeAgent as a draft invoice')
      }
    })
  }

  async function updateStatus(nextStatus: InvoiceStatus) {
    setUpdatingStatus(nextStatus)
    setError(null)
    try {
      const response = await fetch(`/api/invoices/${invoice.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Failed to update invoice')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update invoice')
    } finally {
      setUpdatingStatus(null)
    }
  }

  async function cancelInvoice() {
    await updateStatus('cancelled')
    setCancelConfirmOpen(false)
  }

  async function copyPayLink() {
    setCopying(true)
    try {
      let link = linkUrl
      if (!link) {
        const res = await fetch(`/api/invoices/${invoice.id}/sharing`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'link' }),
        })
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
        if (!res.ok || !data.url) throw new Error(data.error ?? 'Could not create the link')
        link = data.url
        router.refresh()
      }
      await navigator.clipboard.writeText(link)
      toast.success('Pay link copied')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not copy the link')
    } finally {
      setCopying(false)
    }
  }

  async function generatePaymentLink() {
    setPaymentLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/stripe/payment-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice_id: invoice.id }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Failed to create Stripe payment link')
      setPaymentLink(data.payment_link)
      toast.success(paymentLink ? 'Stripe link refreshed' : 'Stripe link created')
      router.refresh()
    } catch (paymentError) {
      const message = paymentError instanceof Error ? paymentError.message : 'Failed to create payment link'
      setError(message)
      toast.error(message)
    } finally {
      setPaymentLoading(false)
    }
  }

  async function copyStripeLink() {
    try {
      await navigator.clipboard.writeText(paymentLink)
      toast.success('Stripe link copied')
    } catch {
      toast.error('Failed to copy the Stripe link')
    }
  }

  async function createRecurringSubscription() {
    setSubscriptionLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/stripe/subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice_id: invoice.id, interval: recurringInterval }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Failed to create recurring payment')
      setSubscriptionState({ isRecurring: true, interval: recurringInterval, status: 'incomplete' })
      setShowRecurringModal(false)
      toast.success('Recurring payment set up in Stripe')
      router.refresh()
    } catch (subscriptionError) {
      const message = subscriptionError instanceof Error ? subscriptionError.message : 'Failed to create recurring payment'
      setError(message)
      toast.error(message)
    } finally {
      setSubscriptionLoading(false)
    }
  }

  async function handleDelete() {
    setDeleting(true)
    setError(null)
    // On success this redirects to /invoicing (throws NEXT_REDIRECT); only an
    // explicit { error } comes back.
    const res = await deleteInvoice(invoice.id)
    if (res?.error) {
      setError(res.error)
      setDeleting(false)
      setDeleteConfirmOpen(false)
    }
  }

  // Header line: who, what, when.
  const subline = [
    row.client ?? 'No client set',
    workstream?.label ?? null,
    `Issued ${formatInvoiceDate(invoice.issue_date)}`,
    invoice.due_date ? `Due ${formatInvoiceDate(invoice.due_date)}` : 'Due on receipt',
  ].filter(Boolean) as string[]

  const steps = [
    { label: 'Created', at: shortDate(invoice.created_at), done: true },
    { label: 'Sent', at: shortDate(invoice.sent_at) ?? (stage !== 'draft' && stage !== 'cancelled' ? 'Yes' : null), done: stage !== 'draft' },
    { label: 'Viewed', at: shortDate(invoice.first_viewed_at), done: Boolean(invoice.first_viewed_at) },
    stage === 'paid'
      ? { label: 'Paid', at: shortDate(lastPaidOn), done: true }
      : stage === 'overdue'
        ? { label: amountPaid > 0 ? 'Part paid' : 'Overdue', at: row.dueNote, done: true, tone: 'red' as const }
        : { label: amountPaid > 0 ? 'Part paid' : 'Paid', at: amountPaid > 0 ? shortDate(lastPaidOn) : null, done: amountPaid > 0 },
  ]

  const menuItem = 'block w-full px-4 py-2 text-left hover:bg-[var(--surface-2)]'

  const sendDialog = (
    <RecordEmailDialog
      kind="invoice"
      recordId={invoice.id}
      purpose="send"
      buttonLabel="Send invoice"
      dialogTitle={`Send ${invoice.invoice_number}`}
      hint="The email carries a View and pay button (card or bank transfer), your bank details and the PDF."
      defaultRecipient={recipient}
      defaultSubject={`Invoice ${invoice.invoice_number} from ${SENDER}`}
      defaultMessage={`Hi,\n\nPlease find invoice ${invoice.invoice_number} below. You can view and pay it online, by card or bank transfer, using the button.\n\nThanks,\nRob`}
      remindersDefault
      submitLabel="Send invoice"
      open={sendOpen}
      onOpenChange={setSendOpen}
      onSent={() => router.refresh()}
    />
  )

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <PageHeader
        back={{ href: '/invoicing', label: 'Invoices' }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {invoice.invoice_number}
            <span className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 font-sans text-xs font-semibold tracking-normal ${STAGE_PILL[stage]}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {row.statusLabel}
            </span>
          </span>
        }
        description={subline.join(' · ')}
        actions={
          <>
            <a href={`/api/invoices/${invoice.id}/pdf`} className="btn btn-ghost">
              Download PDF
            </a>
            {stage === 'draft' ? (
              <Link href={`/invoicing/${invoice.id}/edit`} className="btn btn-ghost">
                Edit
              </Link>
            ) : null}
            {owed ? (
              <button type="button" onClick={() => void copyPayLink()} disabled={copying} className="btn btn-ghost">
                {copying ? 'Copying…' : 'Copy pay link'}
              </button>
            ) : null}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="btn btn-ghost px-3"
                aria-label="More actions"
                aria-expanded={menuOpen}
              >
                ···
              </button>
              {menuOpen ? (
                <div className="absolute right-0 z-30 mt-1 w-60 overflow-hidden rounded-card border border-[color:var(--border)] bg-[var(--bg)] py-1 text-left text-sm shadow-[var(--shadow-lg)]">
                  {stage !== 'draft' && stage !== 'cancelled' ? (
                    <button type="button" className={menuItem} onClick={() => { setMenuOpen(false); setResendOpen(true) }}>
                      Email invoice again
                    </button>
                  ) : null}
                  {linkUrl ? (
                    <a href={linkUrl} target="_blank" rel="noopener noreferrer" className={menuItem}>
                      Open client view
                    </a>
                  ) : null}
                  {stage === 'draft' ? (
                    <button type="button" className={menuItem} disabled={updatingStatus !== null} onClick={() => { setMenuOpen(false); void updateStatus('sent') }}>
                      Mark as sent (sent outside the OS)
                    </button>
                  ) : null}
                  {isAdmin ? (
                    faUrl ? (
                      <a href={faUrl} target="_blank" rel="noopener noreferrer" className={menuItem}>
                        Open in FreeAgent
                      </a>
                    ) : (
                      <button type="button" className={menuItem} disabled={faPending} onClick={sendToFreeAgent}>
                        {faPending ? 'Sending to FreeAgent…' : 'Send to FreeAgent'}
                      </button>
                    )
                  ) : null}
                  {stage !== 'paid' && stage !== 'cancelled' && !subscriptionState.isRecurring ? (
                    <button type="button" className={menuItem} onClick={() => { setMenuOpen(false); setShowRecurringModal(true) }}>
                      Set up recurring payment
                    </button>
                  ) : null}
                  {stage === 'draft' || owed ? (
                    <button
                      type="button"
                      className={`${menuItem} border-t border-[color:var(--border)] text-[color:var(--red-strong)]`}
                      onClick={() => { setMenuOpen(false); setCancelConfirmOpen(true) }}
                    >
                      Cancel invoice
                    </button>
                  ) : null}
                  {isAdmin ? (
                    <button
                      type="button"
                      className={`${menuItem} text-[color:var(--red-strong)]`}
                      onClick={() => { setMenuOpen(false); setDeleteConfirmOpen(true) }}
                    >
                      Delete invoice
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
            {owed ? (
              <button type="button" onClick={() => setRecordPaymentOpen(true)} className="btn btn-ghost">
                Record payment
              </button>
            ) : null}
            {stage === 'draft' ? (
              <button type="button" onClick={() => setSendOpen(true)} className="btn btn-primary">
                Send invoice
              </button>
            ) : null}
            {owed ? (
              <RecordEmailDialog
                kind="invoice"
                recordId={invoice.id}
                purpose="reminder"
                buttonLabel="Send reminder"
                dialogTitle={`Remind about ${invoice.invoice_number}`}
                hint="The email carries a View and pay button, your bank details and the PDF."
                defaultRecipient={recipient}
                defaultSubject={manual.subject}
                defaultMessage={manual.message}
                submitLabel="Send reminder"
                buttonClassName="btn btn-primary"
                onSent={() => router.refresh()}
              />
            ) : null}
          </>
        }
      />

      {stage === 'draft' ? sendDialog : null}
      {stage !== 'draft' && stage !== 'cancelled' ? (
        <RecordEmailDialog
          kind="invoice"
          recordId={invoice.id}
          purpose="send"
          buttonLabel="Email invoice again"
          dialogTitle={`Email ${invoice.invoice_number} again`}
          hint="The email carries a View and pay button (card or bank transfer), your bank details and the PDF."
          defaultRecipient={recipient}
          defaultSubject={`Invoice ${invoice.invoice_number} from ${SENDER}`}
          defaultMessage={`Hi,\n\nPlease find invoice ${invoice.invoice_number} below. You can view and pay it online, by card or bank transfer, using the button.\n\nThanks,\nRob`}
          remindersDefault={Boolean(invoice.auto_reminders)}
          submitLabel="Send"
          open={resendOpen}
          onOpenChange={setResendOpen}
          onSent={() => router.refresh()}
        />
      ) : null}

      {warning === 'edit-blocked' ? (
        <div className="rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] px-5 py-3 text-sm text-[color:var(--amber-strong)]">
          Only draft invoices can be edited. Cancel this one and raise a new invoice to change it.
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-card border border-[color:var(--red)] bg-[var(--red-dim)] px-5 py-3 text-sm text-[color:var(--red-strong)]">
          {error}
        </div>
      ) : null}

      {stage === 'cancelled' ? (
        <div className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-5 py-3 text-sm text-[color:var(--text-2)]">
          This invoice is cancelled. The client link no longer works and no reminders go out.
        </div>
      ) : (
        <ProgressStrip steps={steps} />
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <section className="os-card p-6 sm:p-10">
            <InvoiceDocument
              invoice={invoice}
              billTo={billTo}
              companySettings={companySettings}
              totals={totals}
              amountPaid={amountPaid}
              balance={balance}
              heading
            >
              {stage !== 'cancelled' && stage !== 'paid' ? (
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-[color:var(--text)]">Pay {formatMoney(balance, currency)} online</p>
                    <p className="text-xs text-[color:var(--text-2)]">
                      {linkUrl ? 'Bank transfer details first, card as an option. This box and link are on the PDF and email.' : 'Added to the PDF and email when you send the invoice.'}
                    </p>
                  </div>
                  {linkUrl ? (
                    <a href={linkUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
                      Client view
                    </a>
                  ) : null}
                </div>
              ) : null}
            </InvoiceDocument>
          </section>

          {stage !== 'draft' && stage !== 'cancelled' ? (
            <InvoicePayments
              invoiceId={invoice.id}
              currency={currency}
              total={totals.total}
              initialPayments={payments}
              status={invoice.status}
              recordOpen={recordPaymentOpen}
              onRecordOpenChange={setRecordPaymentOpen}
              hideSummary
            />
          ) : null}
        </div>

        <aside className="order-first space-y-4 lg:order-none">
          <div className="os-card p-5">
            <p className="text-xs font-medium text-[color:var(--text-3)]">
              {stage === 'paid' ? 'Paid in full' : stage === 'draft' ? 'Invoice total' : stage === 'cancelled' ? 'Cancelled' : amountPaid > 0 ? 'Balance due' : 'Amount due'}
            </p>
            <p className={`mt-1 text-3xl font-semibold tabular-nums tracking-tight ${stage === 'overdue' ? 'text-[color:var(--red-strong)]' : stage === 'paid' ? 'text-[color:var(--emerald-strong)]' : 'text-[color:var(--text)]'}`}>
              {formatMoney(owed ? balance : totals.total, currency)}
            </p>
            {row.gbpEquivalent !== null ? (
              <p className="mt-0.5 text-xs text-[color:var(--text-3)]">About {formatMoney(row.gbpEquivalent, 'GBP')} at the invoice rate</p>
            ) : null}
            {amountPaid > 0 && owed ? (
              <>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]">
                  <div className="h-full rounded-full bg-[var(--emerald)]" style={{ width: `${Math.min(100, (amountPaid / totals.total) * 100)}%` }} />
                </div>
                <p className="mt-1.5 text-xs text-[color:var(--text-2)]">
                  {formatMoney(amountPaid, currency)} of {formatMoney(totals.total, currency)} received
                </p>
              </>
            ) : null}
            {row.dueNote ? (
              <p className={`mt-2 text-sm font-medium ${row.dueTone === 'late' ? 'text-[color:var(--red-strong)]' : row.dueTone === 'soon' ? 'text-[color:var(--amber-strong)]' : 'text-[color:var(--text-2)]'}`}>
                {row.dueTone === 'late' ? row.dueNote.replace(/^./, (c) => c.toUpperCase()) : row.dueNote === 'Due today' ? 'Due today' : `Due ${row.dueNote}`}
              </p>
            ) : null}
            {stage === 'paid' && lastPaidOn ? (
              <p className="mt-2 text-sm text-[color:var(--text-2)]">Settled {formatInvoiceDate(lastPaidOn)}</p>
            ) : null}
            {owed ? (
              <>
                <button type="button" onClick={() => setRecordPaymentOpen(true)} className="btn btn-ghost mt-4 w-full justify-center">
                  Record payment
                </button>
                <p className="mt-2 text-xs text-[color:var(--text-3)]">Matched Revolut transfers and card payments are recorded automatically.</p>
              </>
            ) : null}
            {stage === 'draft' ? (
              <p className="mt-3 text-xs text-[color:var(--text-3)]">Not sent yet. Sending emails the PDF and a pay link, and starts reminders if you tick the box.</p>
            ) : null}
          </div>

          {stage !== 'cancelled' ? (
            <InvoiceSharePanel
              invoice={invoice}
              events={events}
              payments={payments}
              balance={balance}
              recipient={billTo.bill_to_email ?? contact?.email ?? null}
              phone={billTo.bill_to_phone ?? contact?.phone ?? null}
              linkUrl={linkUrl}
              hideReminder
            />
          ) : null}

          <div className="os-card p-5">
            <h2 className="text-sm font-semibold text-[color:var(--text)]">Details</h2>
            <dl className="mt-2 divide-y divide-[color:var(--border)]">
              <DetailRow label="Client">
                {account ? (
                  <Link href={`/crm/accounts/${account.id}`} className="hover:underline">{row.client ?? account.name}</Link>
                ) : contact ? (
                  <Link href={`/crm/contacts/${contact.id}`} className="hover:underline">{row.client ?? contact.name}</Link>
                ) : (
                  row.client ?? <span className="text-[color:var(--amber-strong)]">No client set</span>
                )}
              </DetailRow>
              {recipient ? <DetailRow label="Sends to"><span className="break-all">{recipient}</span></DetailRow> : null}
              <DetailRow label="Workstream">
                {workstream ? <WorkstreamBadge label={workstream.label} slug={workstream.slug} colour={workstream.colour} /> : 'None'}
              </DetailRow>
              {invoice.po_number ? <DetailRow label="PO number">{invoice.po_number}</DetailRow> : null}
              <DetailRow label="Currency">{currency}</DetailRow>
              {bankAccountLabel ? <DetailRow label="Paid into">{bankAccountLabel}</DetailRow> : null}
              {subscriptionState.isRecurring && subscriptionState.interval ? (
                <DetailRow label="Recurring">
                  {formatMoney(totals.total, currency)}/{subscriptionState.interval}
                  {subscriptionState.status ? <span className="block text-xs text-[color:var(--text-3)]">{subscriptionState.status}</span> : null}
                </DetailRow>
              ) : null}
              {isAdmin ? (
                <DetailRow label="FreeAgent">
                  {faUrl ? (
                    <a href={faUrl} target="_blank" rel="noopener noreferrer" className="text-[color:var(--accent-strong)] hover:underline">Open</a>
                  ) : (
                    <button type="button" onClick={sendToFreeAgent} disabled={faPending} className="text-[color:var(--accent-strong)] hover:underline">
                      {faPending ? 'Sending…' : 'Send as draft'}
                    </button>
                  )}
                </DetailRow>
              ) : null}
            </dl>
          </div>

          {stage !== 'cancelled' && stage !== 'paid' ? (
            <details className="os-card group p-5">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-[color:var(--text)]">
                More ways to get paid
                <span className="text-[color:var(--text-3)] transition group-open:rotate-180">⌄</span>
              </summary>
              <p className="mt-2 text-xs text-[color:var(--text-3)]">
                The online invoice already takes card (Revolut) and bank transfer. Use these only for a one-off link.
              </p>
              <div className="mt-4 space-y-4">
                <CardPaymentPanel entityType="invoice" entityId={invoice.id} currency={currency} disabledReason={null} />
                <div className="rounded-card border border-[color:var(--border)] p-4">
                  <p className="text-sm font-semibold text-[color:var(--text)]">Stripe link</p>
                  {paymentLink ? (
                    <>
                      <p className="mt-2 break-all text-xs text-[color:var(--text-2)]">{paymentLink}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void copyStripeLink()} className="btn btn-ghost btn-sm">Copy</button>
                        <button type="button" onClick={() => void generatePaymentLink()} disabled={paymentLoading} className="btn btn-ghost btn-sm">
                          {paymentLoading ? 'Refreshing…' : 'Refresh'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <button type="button" onClick={() => void generatePaymentLink()} disabled={paymentLoading} className="btn btn-ghost btn-sm mt-3">
                      {paymentLoading ? 'Creating…' : 'Create Stripe link'}
                    </button>
                  )}
                </div>
              </div>
            </details>
          ) : null}
        </aside>
      </div>

      {showRecurringModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--navy)]/45 px-4">
          <div className="w-full max-w-md rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-6 shadow-[var(--shadow-lg)]">
            <h2 className="os-section-title">Set up recurring payment</h2>
            <p className="mt-2 text-sm text-[color:var(--text-2)]">Bills the client through Stripe on a schedule.</p>
            <div className="mt-6 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
              <p className="os-label">Amount</p>
              <p className="stat-value mt-2">{formatMoney(totals.total, currency)}</p>
            </div>
            <div className="mt-6 flex gap-3">
              {(['month', 'year'] as const).map((interval) => (
                <button
                  key={interval}
                  type="button"
                  onClick={() => setRecurringInterval(interval)}
                  className={`flex-1 rounded-control border px-4 py-3 text-sm font-medium transition ${
                    recurringInterval === interval
                      ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                      : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'
                  }`}
                >
                  {interval === 'month' ? 'Monthly' : 'Yearly'}
                </button>
              ))}
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setShowRecurringModal(false)} className="btn btn-ghost">
                Cancel
              </button>
              <button type="button" onClick={() => void createRecurringSubscription()} disabled={subscriptionLoading} className="btn btn-primary">
                {subscriptionLoading ? 'Setting up…' : 'Confirm recurring payment'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title={`Cancel ${invoice.invoice_number}?`}
        description="It stays on record as cancelled and stops any reminders. The client link stops working."
        confirmLabel="Cancel invoice"
        onConfirm={() => void cancelInvoice()}
        loading={updatingStatus === 'cancelled'}
        variant="warning"
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title={`Delete invoice ${invoice.invoice_number}?`}
        description="This can be restored from the database if needed."
        confirmLabel="Delete invoice"
        onConfirm={() => void handleDelete()}
        loading={deleting}
        variant="destructive"
      />
    </div>
  )
}
