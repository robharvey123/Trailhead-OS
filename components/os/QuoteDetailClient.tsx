'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api-fetch'
import PageHeader from '@/components/ui/PageHeader'
import QuoteDocument from '@/components/quote/QuoteDocument'
import type { CompanySettings } from '@/lib/company-settings'
import { formatInvoiceDate } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import { priceLine } from '@/lib/quotes/price-shape'
import type { QuoteRow } from '@/lib/quotes/list'
import { buildPublicItems } from '@/lib/quotes/projection'
import { defaultSelection } from '@/lib/quotes/selection'
import ConfirmDialog from './ConfirmDialog'
import EmailThread from './EmailThread'
import CardPaymentPanel from './CardPaymentPanel'
import ProgressStrip from './ProgressStrip'
import QuoteClientPagePanel, { type ClientPageData } from './QuoteClientPagePanel'
import QuoteContractPanel, { type QuoteContractData } from './QuoteContractPanel'
import QuoteHeaderFields, { type QuoteFieldOptions } from './QuoteHeaderFields'
import QuoteLineItemsEditor from './QuoteLineItemsEditor'
import RecordEmailDialog from './RecordEmailDialog'
import WorkstreamBadge from './WorkstreamBadge'
import { QUOTE_STAGE_PILL } from './quotes/stage'
import {
  calculateTotals,
  type QuoteDraftContent,
  type QuoteListItem,
  type QuoteVersion,
} from '@/lib/types'

function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  return formatInvoiceDate(iso.slice(0, 10)).replace(/ \d{4}$/, '')
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className="text-[color:var(--text-3)]">{label}</dt>
      <dd className="text-right text-[color:var(--text)]">{children}</dd>
    </div>
  )
}

function Fold({ title, hint, children, defaultOpen = false }: { title: string; hint?: string; children: React.ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="os-card group p-5" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
        <span>
          <span className="text-sm font-semibold text-[color:var(--text)]">{title}</span>
          {hint ? <span className="block text-xs text-[color:var(--text-3)]">{hint}</span> : null}
        </span>
        <span className="text-[color:var(--text-3)] transition group-open:rotate-180">⌄</span>
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  )
}


function buildDraftContent(quote: QuoteListItem): QuoteDraftContent {
  if (quote.final_content) {
    return quote.final_content
  }

  if (quote.draft_content) {
    return quote.draft_content
  }

  return {
    overview: quote.summary ?? '',
    approach: quote.scope[0]?.description ?? '',
    scope: quote.scope.map((phase) => `${phase.phase}: ${phase.description}`),
    assumptions: quote.notes
      ? quote.notes
          .split(/\n|\.|;/)
          .map((entry) => entry.trim())
          .filter(Boolean)
      : [],
    pricing: quote.line_items.map((item) => ({
      item: item.description,
      description: `${item.qty} x ${item.type}`,
      amount: `GBP ${(item.qty * item.unit_price).toFixed(2)}`,
    })),
    next_steps: 'Confirm the scope and approve the quote to move into delivery planning.',
  }
}

function listToText(items: string[]) {
  return items.join('\n')
}

function parseList(value: string) {
  return value
    .split(/\n|,/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function formatVersionTimestamp(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(value))
}


export default function QuoteDetailClient({
  quote,
  versions,
  clientPage,
  fieldOptions,
  warning,
  row,
  companySettings = null,
  openSend = false,
  contractData = null,
}: {
  quote: QuoteListItem
  versions: QuoteVersion[]
  clientPage: ClientPageData
  fieldOptions: QuoteFieldOptions
  warning?: string | null
  /** List view-model for this quote: stage, labels and validity note. */
  row: QuoteRow
  companySettings?: CompanySettings | null
  /** Open the send dialog on load (from Save and send on the form). */
  openSend?: boolean
  /** The service agreement the client signs on acceptance. */
  contractData?: QuoteContractData | null
}) {
  const router = useRouter()
  const [quoteState, setQuoteState] = useState(quote)
  const [loadingAction, setLoadingAction] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draftContent, setDraftContent] = useState<QuoteDraftContent>(() => buildDraftContent(quote))
  const [draftSaveState, setDraftSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [draftSaveMessage, setDraftSaveMessage] = useState<string | null>(null)
  const draftTimeoutRef = useRef<number | null>(null)
  const lastSavedDraftRef = useRef(JSON.stringify(buildDraftContent(quote)))
  const isLocked =
    quoteState.status === 'sent' || quoteState.status === 'accepted' || quoteState.status === 'converted'
  const totals = calculateTotals(quoteState.line_items, quoteState.vat_rate)

  useEffect(() => {
    setQuoteState(quote)
    const nextDraftContent = buildDraftContent(quote)
    setDraftContent(nextDraftContent)
    lastSavedDraftRef.current = JSON.stringify(nextDraftContent)
    setDraftSaveState('idle')
    setDraftSaveMessage(null)
  }, [quote])

  async function patchQuote(patch: Record<string, unknown>) {
    setLoadingAction(JSON.stringify(patch))
    setError(null)

    try {
      const data = await apiFetch<{ quote: QuoteListItem }>(`/api/quotes/${quoteState.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })

      setQuoteState(data.quote)
      router.refresh()
    } catch (patchError) {
      setError(patchError instanceof Error ? patchError.message : 'Failed to update quote')
    } finally {
      setLoadingAction(null)
    }
  }

  useEffect(() => {
    if (isLocked) {
      return
    }

    const serializedDraft = JSON.stringify(draftContent)
    if (serializedDraft === lastSavedDraftRef.current) {
      return
    }

    setDraftSaveState('saving')
    setDraftSaveMessage('Saving draft...')

    if (draftTimeoutRef.current) {
      window.clearTimeout(draftTimeoutRef.current)
    }

    draftTimeoutRef.current = window.setTimeout(async () => {
      try {
        const { quote: updatedQuote } = await apiFetch<{ quote: QuoteListItem }>(
          `/api/quotes/${quoteState.id}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draft_content: draftContent,
              summary: draftContent.overview,
              notes: draftContent.assumptions.join('\n'),
            }),
          }
        )

        const normalizedDraft = buildDraftContent(updatedQuote)
        const normalizedDraftJson = JSON.stringify(normalizedDraft)
        lastSavedDraftRef.current = normalizedDraftJson
        setQuoteState(updatedQuote)
        setDraftContent(normalizedDraft)
        setDraftSaveState('saved')
        setDraftSaveMessage(
          `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        )
        router.refresh()
      } catch (saveError) {
        setDraftSaveState('error')
        setDraftSaveMessage(
          saveError instanceof Error ? saveError.message : 'Failed to save draft content'
        )
      }
    }, 1000)

    return () => {
      if (draftTimeoutRef.current) {
        window.clearTimeout(draftTimeoutRef.current)
      }
    }
  }, [draftContent, isLocked, quoteState.id, router])

  async function setArchived(next: boolean) {
    setLoadingAction(next ? 'archive' : 'restore')
    try {
      await apiFetch(`/api/quotes/${quoteState.id}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: next }),
      })
      setArchivedState(next)
      toast.success(next ? `${quoteState.quote_number} archived` : `${quoteState.quote_number} restored`, {
        action: { label: 'Undo', onClick: () => void setArchived(!next) },
      })
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the quote')
    } finally {
      setLoadingAction(null)
    }
  }

  async function deleteQuote() {
    setLoadingAction('delete')
    try {
      await apiFetch(`/api/quotes/${quoteState.id}`, { method: 'DELETE' })
      toast.success(`${quoteState.quote_number} deleted`)
      router.push('/quotes')
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete the quote')
      setLoadingAction(null)
      setDeleteOpen(false)
    }
  }

  async function duplicateQuote() {
    setLoadingAction('duplicate')
    setError(null)

    try {
      const data = await apiFetch<{ quote: QuoteListItem }>('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...quoteState,
          title: `Copy of ${quoteState.title}`,
          status: 'draft',
          converted_invoice_id: null,
          issue_date: new Date().toISOString().slice(0, 10),
          ai_generated: false,
          ai_generated_at: null,
          sent_at: null,
        }),
      })

      router.push(`/quotes/${data.quote.id}`)
      router.refresh()
    } catch (duplicateError) {
      setError(duplicateError instanceof Error ? duplicateError.message : 'Failed to duplicate quote')
      setLoadingAction(null)
    }
  }

  async function convertToInvoice() {
    setLoadingAction('convert')
    setError(null)

    try {
      const response = await fetch(`/api/quotes/${quoteState.id}/convert`, { method: 'POST' })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to convert quote')
      }

      router.push(`/invoicing/${data.invoice_id}`)
      router.refresh()
    } catch (convertError) {
      setError(convertError instanceof Error ? convertError.message : 'Failed to convert quote')
      setLoadingAction(null)
    }
  }

  async function createProjectFromQuote(aiPlan: boolean) {
    setLoadingAction(aiPlan ? 'create-project-ai' : 'create-project')
    setError(null)

    try {
      const data = await apiFetch<{ project_id: string }>(`/api/quotes/${quoteState.id}/project`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_plan: aiPlan }),
      })

      router.push(`/projects/records/${data.project_id}`)
      router.refresh()
    } catch (projectError) {
      setError(projectError instanceof Error ? projectError.message : 'Failed to create project from quote')
      setLoadingAction(null)
    }
  }

  async function markReadyToSend() {
    await patchQuote({
      status: 'review',
      final_content: draftContent,
      summary: draftContent.overview,
      notes: draftContent.assumptions.join('\n'),
    })
  }

  async function handleQuoteSent() {
    const now = new Date().toISOString()
    await patchQuote({
      status: 'sent',
      sent_at: now,
      final_content: draftContent,
      summary: draftContent.overview,
      notes: draftContent.assumptions.join('\n'),
    })
  }

  const pricingPreview = useMemo(
    () => draftContent.pricing.map((item) => `${item.item}: ${item.amount}`).join(' · '),
    [draftContent.pricing]
  )



  const stage = row.stage
  const [menuOpen, setMenuOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(openSend && stage === 'draft')
  const [resendOpen, setResendOpen] = useState(false)
  const [declineOpen, setDeclineOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [archived, setArchivedState] = useState(row.archived)
  const [copying, setCopying] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const items = useMemo(() => buildPublicItems(quoteState.line_items ?? [], quoteState.scope ?? []), [quoteState.line_items, quoteState.scope])
  const acceptance = clientPage.acceptance
  const selectedIds = acceptance ? acceptance.selected_line_item_ids : defaultSelection(items)
  const editable = quoteState.status === 'draft' || quoteState.status === 'review' || quoteState.status === 'sent'
  const live = stage === 'draft' || stage === 'open'
  const recipient = quoteState.contact?.email ?? quoteState.enquiry?.contact_email ?? null
  const firstName = quoteState.contact?.name?.trim().split(/\s+/)[0]
  const clientName = row.client ?? 'there'

  // Drop ?send=1 once used so a refresh does not reopen the dialog.
  useEffect(() => {
    if (openSend) window.history.replaceState(null, '', `/quotes/${quote.id}`)
  }, [openSend, quote.id])

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  async function copyClientLink() {
    setCopying(true)
    try {
      let link = clientPage.publicUrl
      if (!link) {
        const res = await fetch(`/api/quotes/${quoteState.id}/publish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })
        const data = (await res.json().catch(() => ({}))) as { public_url?: string; error?: string; failures?: string[] }
        if (!res.ok || !data.public_url) throw new Error(data.failures?.length ? `Not ready to share: ${data.failures.join(' ')}` : data.error ?? 'Could not create the link')
        link = data.public_url
        router.refresh()
      }
      await navigator.clipboard.writeText(link)
      if (stage === 'draft') {
        // Publishing no longer marks the quote sent. Offer it, for a link shared by hand.
        toast.success('Client link copied', {
          description: 'Still a draft. Mark it as sent once you have shared the link.',
          action: { label: 'Mark as sent', onClick: () => void handleQuoteSent() },
        })
      } else {
        toast.success('Client link copied')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not copy the link')
    } finally {
      setCopying(false)
    }
  }

  const subline = [
    row.client ?? 'No client set',
    quoteState.workstream?.label ?? null,
    `Issued ${formatInvoiceDate(quoteState.issue_date)}`,
    quoteState.valid_until ? `Valid until ${formatInvoiceDate(quoteState.valid_until.slice(0, 10))}` : 'No expiry set',
  ].filter(Boolean) as string[]

  const sentAt = quoteState.sent_at ?? quoteState.published_at ?? null
  const steps = [
    { label: 'Created', at: shortDate(quoteState.created_at), done: true },
    { label: 'Sent', at: stage !== 'draft' ? shortDate(sentAt) ?? 'Yes' : null, done: stage !== 'draft' },
    { label: 'Viewed', at: shortDate(quoteState.first_viewed_at), done: Boolean(quoteState.first_viewed_at) },
    stage === 'accepted'
      ? { label: quoteState.status === 'converted' ? 'Invoiced' : 'Accepted', at: shortDate(row.decidedOn), done: true }
      : stage === 'declined'
        ? { label: 'Declined', at: shortDate(row.decidedOn), done: true, tone: 'red' as const }
        : stage === 'expired'
          ? { label: 'Expired', at: row.validNote, done: true, tone: 'red' as const }
          : { label: 'Accepted', at: row.validNote && stage === 'open' ? `Valid ${row.validNote}` : null, done: false },
  ]

  const menuItem = 'block w-full px-4 py-2 text-left hover:bg-[var(--surface-2)]'
  const sendMessage = `Hi${firstName ? ` ${firstName}` : ''},\n\nHere's the proposal for ${quoteState.title}. You can switch options on or off, see the total change as you go, and accept online when you're ready. The PDF is attached too.\n\nAny questions, just reply.\n\nBest,\nRob`
  const followUp = `Hi${firstName ? ` ${firstName}` : ''},\n\nJust a quick nudge on the proposal for ${quoteState.title}.${quoteState.valid_until ? ` It is valid until ${formatInvoiceDate(quoteState.valid_until.slice(0, 10))}, and` : ' You'} can accept it online in a couple of clicks.\n\nAny questions, just reply.\n\nBest,\nRob`

  const amountLabel =
    stage === 'accepted' ? (row.value <= 0 && row.monthly > 0 ? 'Accepted monthly fee' : 'Accepted total') : stage === 'declined' ? 'Declined' : stage === 'expired' ? 'Expired quote' : stage === 'open' ? 'Awaiting reply' : 'Quote total'

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <PageHeader
        back={{ href: '/quotes', label: 'Quotes' }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {quoteState.quote_number}
            <span className={`inline-flex items-center gap-1.5 rounded-chip px-2.5 py-1 font-sans text-xs font-semibold tracking-normal ${QUOTE_STAGE_PILL[stage]}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {row.statusLabel}
            </span>
          </span>
        }
        description={subline.join(' · ')}
        actions={
          <>
            <a href={`/api/quotes/${quoteState.id}/pdf`} className="btn btn-ghost">
              Download PDF
            </a>
            {editable ? (
              <Link href={`/quotes/${quoteState.id}/edit`} className="btn btn-ghost">
                Edit
              </Link>
            ) : null}
            {live ? (
              <button type="button" onClick={() => void copyClientLink()} disabled={copying} className="btn btn-ghost">
                {copying ? 'Copying…' : 'Copy client link'}
              </button>
            ) : null}
            <div className="relative" ref={menuRef}>
              <button type="button" onClick={() => setMenuOpen((v) => !v)} className="btn btn-ghost px-3" aria-label="More actions" aria-expanded={menuOpen}>
                ···
              </button>
              {menuOpen ? (
                <div className="absolute right-0 z-30 mt-1 w-60 overflow-hidden rounded-card border border-[color:var(--border)] bg-[var(--bg)] py-1 text-left text-sm shadow-[var(--shadow-lg)]">
                  {stage !== 'draft' ? (
                    <button type="button" className={menuItem} onClick={() => { setMenuOpen(false); setResendOpen(true) }}>
                      Email quote again
                    </button>
                  ) : null}
                  {clientPage.publicUrl ? (
                    <a href={clientPage.publicUrl} target="_blank" rel="noopener noreferrer" className={menuItem}>
                      Open client view
                    </a>
                  ) : (
                    <a href={`/quotes/${quoteState.id}/preview`} target="_blank" rel="noopener noreferrer" className={menuItem}>
                      Preview as client
                    </a>
                  )}
                  {stage === 'draft' ? (
                    <button type="button" className={menuItem} disabled={loadingAction !== null} onClick={() => { setMenuOpen(false); void handleQuoteSent() }}>
                      Mark as sent (sent outside the OS)
                    </button>
                  ) : null}
                  {quoteState.status === 'draft' ? (
                    <button type="button" className={menuItem} disabled={loadingAction !== null} onClick={() => { setMenuOpen(false); void markReadyToSend() }}>
                      Mark ready to send
                    </button>
                  ) : null}
                  {stage === 'open' || stage === 'expired' ? (
                    <button type="button" className={menuItem} disabled={loadingAction !== null} onClick={() => { setMenuOpen(false); void patchQuote({ status: 'accepted' }) }}>
                      Mark as accepted
                    </button>
                  ) : null}
                  <button type="button" className={menuItem} disabled={loadingAction !== null} onClick={() => { setMenuOpen(false); void duplicateQuote() }}>
                    Duplicate quote
                  </button>
                  {quoteState.status !== 'converted' && stage !== 'accepted' ? (
                    <button type="button" className={menuItem} disabled={loadingAction !== null} onClick={() => { setMenuOpen(false); void convertToInvoice() }}>
                      Convert to invoice
                    </button>
                  ) : null}
                  {stage === 'open' || stage === 'expired' || stage === 'draft' ? (
                    <button
                      type="button"
                      className={`${menuItem} border-t border-[color:var(--border)] text-[color:var(--red-strong)]`}
                      onClick={() => { setMenuOpen(false); setDeclineOpen(true) }}
                    >
                      Mark as declined
                    </button>
                  ) : null}
                  <div className="border-t border-[color:var(--border)]">
                    <button
                      type="button"
                      className={menuItem}
                      disabled={loadingAction !== null}
                      onClick={() => { setMenuOpen(false); void setArchived(!archived) }}
                    >
                      {archived ? 'Restore from archive' : 'Archive quote'}
                    </button>
                    {row.deleteBlocked ? (
                      <p className="px-4 pb-2 pt-1 text-xs text-[color:var(--text-3)]">{row.deleteBlocked}</p>
                    ) : (
                      <button
                        type="button"
                        className={`${menuItem} text-[color:var(--red-strong)]`}
                        disabled={loadingAction !== null}
                        onClick={() => { setMenuOpen(false); setDeleteOpen(true) }}
                      >
                        Delete quote
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
            {stage === 'draft' ? (
              <button type="button" onClick={() => setSendOpen(true)} className="btn btn-primary">
                Send quote
              </button>
            ) : stage === 'open' ? (
              <RecordEmailDialog
                kind="quote"
                recordId={quoteState.id}
                buttonLabel="Follow up"
                dialogTitle={`Follow up on ${quoteState.quote_number}`}
                hint="The email carries a View proposal button and the PDF."
                defaultRecipient={recipient}
                defaultSubject={`Your proposal: ${quoteState.title}`}
                defaultMessage={followUp}
                submitLabel="Send"
                buttonClassName="btn btn-primary"
                onSent={() => router.refresh()}
              />
            ) : stage === 'accepted' && quoteState.status !== 'converted' ? (
              <button type="button" onClick={() => void convertToInvoice()} disabled={loadingAction !== null} className="btn btn-primary">
                {loadingAction === 'convert' ? 'Converting…' : 'Convert to invoice'}
              </button>
            ) : quoteState.status === 'converted' && quoteState.invoice ? (
              <Link href={`/invoicing/${quoteState.invoice.id}`} className="btn btn-primary">
                View invoice {quoteState.invoice.invoice_number}
              </Link>
            ) : null}
          </>
        }
      />

      {stage === 'draft' ? (
        <RecordEmailDialog
          kind="quote"
          recordId={quoteState.id}
          buttonLabel="Send quote"
          dialogTitle={`Send ${quoteState.quote_number}`}
          hint="Publishes the client page if needed. The email carries a View proposal button and the PDF."
          defaultRecipient={recipient}
          defaultSubject={`Your proposal: ${quoteState.title}`}
          defaultMessage={sendMessage}
          submitLabel="Send quote"
          open={sendOpen}
          onOpenChange={setSendOpen}
          onSent={handleQuoteSent}
        />
      ) : (
        <RecordEmailDialog
          kind="quote"
          recordId={quoteState.id}
          buttonLabel="Email quote again"
          dialogTitle={`Email ${quoteState.quote_number} again`}
          hint="The email carries a View proposal button and the PDF."
          defaultRecipient={recipient}
          defaultSubject={`Quote ${quoteState.quote_number}: ${quoteState.title}`}
          defaultMessage={sendMessage}
          submitLabel="Send"
          open={resendOpen}
          onOpenChange={setResendOpen}
          onSent={() => router.refresh()}
        />
      )}

      {archived ? (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-5 py-3 text-sm text-[color:var(--text-2)]">
          <span className="flex-1">Archived. This quote is hidden from the quote list and the open totals. Nothing else has changed.</span>
          <button type="button" onClick={() => void setArchived(false)} disabled={loadingAction !== null} className="btn btn-ghost btn-sm">
            {loadingAction === 'restore' ? 'Restoring…' : 'Restore'}
          </button>
        </div>
      ) : null}

      {warning === 'edit-blocked' ? (
        <div className="rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] px-5 py-3 text-sm text-[color:var(--amber-strong)]">
          Accepted and converted quotes are locked. Duplicate this one to change it.
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-card border border-[color:var(--red)] bg-[var(--red-dim)] px-5 py-3 text-sm text-[color:var(--red-strong)]">
          {error}
        </div>
      ) : null}

      <ProgressStrip steps={steps} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <section className="os-card p-6 sm:p-10">
            <QuoteDocument
              companySettings={companySettings}
              heading
              quote={{
                number: quoteState.quote_number,
                title: quoteState.title,
                summary: quoteState.summary ?? null,
                issueDate: quoteState.issue_date,
                validUntil: quoteState.valid_until ? quoteState.valid_until.slice(0, 10) : null,
                timeline: quoteState.estimated_timeline ?? null,
                preparedFor: { name: row.client, contact: quoteState.contact?.name ?? null },
                items,
                selectedIds,
                vatRate: Number(quoteState.vat_rate) || 0,
                paymentTerms: quoteState.payment_terms ?? null,
                notes: quoteState.notes ?? null,
              }}
            >
              {live ? (
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-[color:var(--text)]">Accept {priceLine(row.value, row.monthly)} online</p>
                    <p className="text-xs text-[color:var(--text-2)]">
                      {clientPage.publicUrl
                        ? 'The client switches options on or off and accepts on their page. The link is on the PDF and email.'
                        : 'A client page to accept online is published when you send the quote.'}
                    </p>
                  </div>
                  {clientPage.publicUrl ? (
                    <a href={clientPage.publicUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
                      Client view
                    </a>
                  ) : (
                    <a href={`/quotes/${quoteState.id}/preview`} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
                      Preview
                    </a>
                  )}
                </div>
              ) : null}
            </QuoteDocument>
          </section>

          {editable ? (
            <Fold title="Quick edit line items" hint="Prices, options and client descriptions, without leaving the page.">
              <QuoteLineItemsEditor quote={quoteState} onSaved={setQuoteState} />
            </Fold>
          ) : null}

          <Fold title="Proposal write-up" hint={draftSaveMessage ?? (isLocked ? 'Locked after sending' : 'Overview, approach, scope and next steps. Autosaves.')}>
            <div className="grid gap-5">
              <label className="block">
                <span className="field-label">Overview</span>
                <textarea
                  rows={4}
                  value={draftContent.overview}
                  disabled={isLocked}
                  onChange={(event) => setDraftContent((current) => ({ ...current, overview: event.target.value }))}
                  className="os-textarea mt-2 w-full px-4 py-3 text-sm disabled:opacity-50"
                />
              </label>
              <label className="block">
                <span className="field-label">Approach</span>
                <textarea
                  rows={5}
                  value={draftContent.approach}
                  disabled={isLocked}
                  onChange={(event) => setDraftContent((current) => ({ ...current, approach: event.target.value }))}
                  className="os-textarea mt-2 w-full px-4 py-3 text-sm disabled:opacity-50"
                />
              </label>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <label className="block">
                  <span className="field-label">Scope bullets</span>
                  <textarea
                    rows={7}
                    value={listToText(draftContent.scope)}
                    disabled={isLocked}
                    onChange={(event) => setDraftContent((current) => ({ ...current, scope: parseList(event.target.value) }))}
                    className="os-textarea mt-2 w-full px-4 py-3 text-sm disabled:opacity-50"
                  />
                </label>
                <label className="block">
                  <span className="field-label">Assumptions</span>
                  <textarea
                    rows={7}
                    value={listToText(draftContent.assumptions)}
                    disabled={isLocked}
                    onChange={(event) => setDraftContent((current) => ({ ...current, assumptions: parseList(event.target.value) }))}
                    className="os-textarea mt-2 w-full px-4 py-3 text-sm disabled:opacity-50"
                  />
                </label>
              </div>
              <label className="block">
                <span className="field-label">Pricing summary</span>
                <textarea
                  rows={6}
                  value={draftContent.pricing.map((item) => `${item.item} | ${item.description} | ${item.amount}`).join('\n')}
                  disabled={isLocked}
                  onChange={(event) =>
                    setDraftContent((current) => ({
                      ...current,
                      pricing: event.target.value
                        .split('\n')
                        .map((line) => line.trim())
                        .filter(Boolean)
                        .map((line) => {
                          const [item = '', description = '', amount = ''] = line.split('|').map((part) => part.trim())
                          return { item, description, amount }
                        })
                        .filter((item) => item.item && item.description && item.amount),
                    }))
                  }
                  className="os-textarea mt-2 w-full px-4 py-3 text-sm disabled:opacity-50"
                />
                <p className="mt-2 text-xs text-[color:var(--text-3)]">One item per line in the format: item | description | amount</p>
              </label>
              <label className="block">
                <span className="field-label">Next steps</span>
                <textarea
                  rows={3}
                  value={draftContent.next_steps}
                  disabled={isLocked}
                  onChange={(event) => setDraftContent((current) => ({ ...current, next_steps: event.target.value }))}
                  className="os-textarea mt-2 w-full px-4 py-3 text-sm disabled:opacity-50"
                />
              </label>
              {draftSaveState === 'error' ? <p className="text-xs text-[color:var(--red-strong)]">{draftSaveMessage}</p> : null}
            </div>
          </Fold>

          {quoteState.scope.length ? (
            <Fold title="Scope of work" hint={`${quoteState.scope.length} phase${quoteState.scope.length === 1 ? '' : 's'}. Durations and deliverables show on the client page.`}>
              <div className="space-y-4">
                {quoteState.scope.map((phase, index) => (
                  <div key={`${phase.phase}-${index}`} className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="font-semibold text-[color:var(--text)]">
                        {index + 1}. {phase.phase}
                      </p>
                      <span className="rounded-chip border border-[color:var(--border)] px-3 py-1 text-xs text-[color:var(--text-2)]">
                        {phase.duration}
                        {phase.estimated_hours ? ` · ${phase.estimated_hours} hrs` : ''}
                      </span>
                    </div>
                    <p className="mt-3 whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{phase.description}</p>
                    {phase.deliverables.length ? (
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[color:var(--text-2)]">
                        {phase.deliverables.map((deliverable, deliverableIndex) => (
                          <li key={`${deliverable}-${deliverableIndex}`}>{deliverable}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            </Fold>
          ) : null}

          {quoteState.ai_generated && (quoteState.estimated_hours || quoteState.complexity_breakdown) ? (
            <Fold
              title="AI estimate"
              hint={`${quoteState.estimated_hours ?? '-'} hours${quoteState.estimated_timeline ? ` · ${quoteState.estimated_timeline}` : ''}. Internal only.`}
            >
              {pricingPreview ? <p className="text-sm text-[color:var(--text-2)]">{pricingPreview}</p> : null}
              {quoteState.complexity_breakdown ? (
                <div className="mt-4 space-y-4">
                  {quoteState.complexity_breakdown.features_scored.length ? (
                    <ul className="list-disc space-y-2 pl-5 text-sm text-[color:var(--text-2)]">
                      {quoteState.complexity_breakdown.features_scored.map((feature, index) => (
                        <li key={`${feature}-${index}`}>{feature}</li>
                      ))}
                    </ul>
                  ) : null}
                  <dl className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
                      <dt className="os-label">Before buffer</dt>
                      <dd className="mt-2 text-base font-medium text-[color:var(--text)]">{quoteState.complexity_breakdown.total_hours_before_buffer} hrs</dd>
                    </div>
                    <div className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
                      <dt className="os-label">Overhead</dt>
                      <dd className="mt-2 text-base font-medium text-[color:var(--text)]">{quoteState.complexity_breakdown.overhead_hours} hrs</dd>
                    </div>
                    <div className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
                      <dt className="os-label">Final with {quoteState.complexity_breakdown.buffer_applied}</dt>
                      <dd className="mt-2 text-base font-medium text-[color:var(--text)]">{quoteState.complexity_breakdown.total_hours_final} hrs</dd>
                    </div>
                  </dl>
                </div>
              ) : null}
            </Fold>
          ) : null}

          {versions.length ? (
            <Fold title="Version history" hint={`${versions.length} AI draft${versions.length === 1 ? '' : 's'}`}>
              <div className="space-y-3">
                {versions.map((version) => (
                  <div
                    key={version.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-[color:var(--text)]">Version {version.version}</p>
                      <p className="text-xs text-[color:var(--text-3)]">{formatVersionTimestamp(version.generated_at)}</p>
                    </div>
                    {!isLocked ? (
                      <button type="button" onClick={() => setDraftContent(version.content)} className="btn btn-ghost btn-sm">
                        Restore into write-up
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            </Fold>
          ) : null}

          <Fold title="Email thread">
            <EmailThread
              contact_id={quoteState.contact_id}
              contact_email={quoteState.contact?.email}
              account_id={quoteState.account_id}
              enquiry_id={quoteState.enquiry_id}
              quote_id={quoteState.id}
              embedded
            />
          </Fold>
        </div>

        <aside className="order-first space-y-4 lg:order-none">
          <div className="os-card p-5">
            <p className="text-xs font-medium text-[color:var(--text-3)]">{amountLabel}</p>
            <p
              className={`mt-1 text-3xl font-semibold tabular-nums tracking-tight ${
                stage === 'accepted' ? 'text-[color:var(--emerald-strong)]' : stage === 'declined' || stage === 'expired' ? 'text-[color:var(--text-3)]' : 'text-[color:var(--text)]'
              }`}
            >
              {formatMoney(row.value <= 0 && row.monthly > 0 ? row.monthly : row.value, 'GBP')}
              {row.value <= 0 && row.monthly > 0 ? <span className="ml-1.5 text-base font-medium text-[color:var(--text-2)]">a month</span> : null}
            </p>
            {row.value > 0 && row.monthly > 0 ? (
              <p className="mt-0.5 text-sm font-medium text-[color:var(--text-2)]">then {formatMoney(row.monthly, 'GBP')} a month</p>
            ) : null}
            {row.maxValue !== null ? (
              <p className="mt-0.5 text-xs text-[color:var(--text-3)]">Up to {formatMoney(row.maxValue, 'GBP')} with every option</p>
            ) : (
              <p className="mt-0.5 text-xs text-[color:var(--text-3)]">{totals.vat_amount > 0 ? `incl. VAT at ${quoteState.vat_rate}%` : 'No VAT'}</p>
            )}
            {row.validNote && (stage === 'open' || stage === 'expired') ? (
              <p
                className={`mt-2 text-sm font-medium ${row.validTone === 'late' ? 'text-[color:var(--red-strong)]' : row.validTone === 'soon' ? 'text-[color:var(--amber-strong)]' : 'text-[color:var(--text-2)]'}`}
              >
                {stage === 'expired' ? `Expired ${row.validNote === 'Expired' ? '' : row.validNote}`.trim() : row.validNote === 'Expires today' ? 'Expires today' : `Expires ${row.validNote}`}
              </p>
            ) : null}
            {acceptance ? (
              <p className="mt-2 text-sm text-[color:var(--text-2)]">
                Accepted by {acceptance.signer_name} on {formatInvoiceDate(acceptance.accepted_at.slice(0, 10))}
              </p>
            ) : null}
            {stage === 'open' || stage === 'expired' ? (
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => void patchQuote({ status: 'accepted' })} disabled={loadingAction !== null} className="btn btn-ghost justify-center">
                  Accepted
                </button>
                <button type="button" onClick={() => setDeclineOpen(true)} disabled={loadingAction !== null} className="btn btn-ghost justify-center">
                  Declined
                </button>
                <p className="col-span-2 text-xs text-[color:var(--text-3)]">Use these when {clientName} replies outside the client page. Online acceptances are recorded automatically.</p>
              </div>
            ) : null}
            {stage === 'draft' ? (
              <p className="mt-3 text-xs text-[color:var(--text-3)]">Not sent yet. Sending publishes the client page and emails the link and PDF.</p>
            ) : null}
          </div>

          <QuoteClientPagePanel quote={quoteState} data={clientPage} />

          {contractData ? (
            <QuoteContractPanel quoteId={quoteState.id} editable={['draft', 'review', 'sent'].includes(quoteState.status)} data={contractData} />
          ) : null}

          {stage === 'accepted' ? (
            <div className="os-card p-5">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Delivery</h2>
              {quoteState.project ? (
                <>
                  <p className="mt-2 text-sm text-[color:var(--text-2)]">Linked to {quoteState.project.name}.</p>
                  <Link href={`/projects/records/${quoteState.project.id}`} className="btn btn-ghost mt-3 w-full justify-center">
                    Open project
                  </Link>
                </>
              ) : (
                <>
                  <p className="mt-2 text-sm text-[color:var(--text-2)]">Turn the agreed scope into a project, milestones and starter tasks.</p>
                  <div className="mt-3 space-y-2">
                    <button type="button" onClick={() => void createProjectFromQuote(true)} disabled={loadingAction !== null} className="btn btn-ghost w-full justify-center">
                      {loadingAction === 'create-project-ai' ? 'Creating AI project…' : 'Create project with AI plan'}
                    </button>
                    <button type="button" onClick={() => void createProjectFromQuote(false)} disabled={loadingAction !== null} className="btn btn-text w-full justify-center">
                      {loadingAction === 'create-project' ? 'Creating project…' : 'Create project only'}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}

          <div className="os-card p-5">
            <h2 className="text-sm font-semibold text-[color:var(--text)]">Details</h2>
            <div className="mt-3">
              <QuoteHeaderFields quote={quoteState} options={fieldOptions} onSaved={setQuoteState} className="grid gap-3" />
            </div>
            <dl className="mt-3 divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]">
              {recipient ? (
                <DetailRow label="Sends to">
                  <span className="break-all">{recipient}</span>
                </DetailRow>
              ) : null}
              <DetailRow label="Workstream">
                {quoteState.workstream ? (
                  <WorkstreamBadge label={quoteState.workstream.label} slug={quoteState.workstream.slug ?? quoteState.workstream.label} colour={quoteState.workstream.colour} />
                ) : (
                  'None'
                )}
              </DetailRow>
              <DetailRow label="Pricing">
                {quoteState.pricing_type === 'time_and_materials' ? 'Time and materials' : quoteState.pricing_type === 'milestone' ? 'Milestones' : 'Fixed'}
                {quoteState.pricing_tier ? <span className="block text-xs text-[color:var(--text-3)]">{quoteState.pricing_tier.name} tier</span> : null}
              </DetailRow>
              <DetailRow label="Version">v{quoteState.version}</DetailRow>
              {quoteState.status === 'converted' && quoteState.invoice ? (
                <DetailRow label="Invoice">
                  <Link href={`/invoicing/${quoteState.invoice.id}`} className="hover:underline">
                    {quoteState.invoice.invoice_number}
                  </Link>
                </DetailRow>
              ) : null}
            </dl>
            {quoteState.internal_notes ? (
              <div className="mt-3 rounded-card border border-dashed border-[color:var(--border)] p-3">
                <p className="text-xs font-semibold text-[color:var(--text-3)]">Internal notes</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{quoteState.internal_notes}</p>
              </div>
            ) : null}
          </div>

          {stage !== 'declined' ? (
            <details className="os-card group p-5">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-[color:var(--text)]">
                Take a deposit
                <span className="text-[color:var(--text-3)] transition group-open:rotate-180">⌄</span>
              </summary>
              <p className="mt-2 text-xs text-[color:var(--text-3)]">A one-off card link, for example a deposit on acceptance.</p>
              <div className="mt-4">
                <CardPaymentPanel entityType="quote" entityId={quoteState.id} defaultAmount={row.value} />
              </div>
            </details>
          ) : null}
        </aside>
      </div>

      <ConfirmDialog
        open={declineOpen}
        onOpenChange={setDeclineOpen}
        title={`Mark ${quoteState.quote_number} as declined?`}
        description="It stays on record as declined and the client page shows it as declined."
        confirmLabel="Mark declined"
        onConfirm={() => {
          setDeclineOpen(false)
          void patchQuote({ status: 'declined' })
        }}
        loading={loadingAction !== null}
        variant="warning"
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (loadingAction !== 'delete') setDeleteOpen(open)
        }}
        title={`Delete ${quoteState.quote_number}?`}
        description={`${row.client ? `${row.client}: ` : ''}${quoteState.title}. It disappears from every list${clientPage.publicUrl ? ' and the client link stops working' : ''}. If you might want it later, archive it instead.`}
        confirmLabel="Delete quote"
        secondaryAction={
          archived
            ? undefined
            : {
                label: 'Archive instead',
                onClick: () => {
                  setDeleteOpen(false)
                  void setArchived(true)
                },
              }
        }
        onConfirm={() => void deleteQuote()}
        loading={loadingAction === 'delete'}
      />
    </div>
  )
}
