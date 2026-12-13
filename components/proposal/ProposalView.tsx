'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PublicQuote } from '@/lib/types'
import { gbp, longDate, noteLines, shortDate } from '@/lib/quotes/format'
import { selectionTotals } from '@/lib/quotes/selection'
import { minimumTermNote, priceShape } from '@/lib/quotes/price-shape'
import AcceptDialog from './AcceptDialog'
import DeclineLink from './DeclineLink'
import FeatureCard from './FeatureCard'
import QuestionForm from './QuestionForm'
import { useCountUp } from './useCountUp'

export interface ProposalContact {
  phoneLabel: string
  phoneHref: string
  whatsappHref: string
}

interface ProposalViewProps {
  quote: PublicQuote
  /** null in preview: there is no public link yet. */
  token: string | null
  initialSelected: string[]
  mode: 'live' | 'preview'
  contact: ProposalContact
  /** Accepted with monthly lines and no Direct Debit yet: where to set it up. */
  directDebitHref?: string | null
  /** The service agreement signed as part of accepting, when the proposal carries one. */
  agreement?: ProposalAgreement | null
}

export interface ProposalAgreement {
  title: string
  signatoryName: string
  prefill: { legal_name: string; company_number: string; address: string; email: string }
  /** Accepted and signed: where the client downloads their signed copy. */
  signedPdfHref: string | null
  /** Minimum term on the agreement in months; 0 or null is rolling monthly. */
  minimumTermMonths?: number | null
}

const STEPS = ['Accept online', 'We confirm the start date', 'Built and reviewed with you', 'Signed off']

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus)]'
const primaryButton = `inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] bg-[color:var(--accent)] px-5 py-3 text-sm font-semibold text-[color:var(--on-accent)] transition-colors hover:bg-[color:var(--blue-bright)] disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`
const secondaryButton = `inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] border border-[color:var(--border-light)] bg-white px-5 py-3 text-sm font-semibold text-[color:var(--text)] transition-colors hover:bg-[color:var(--surface-2)] ${focusRing}`

export default function ProposalView({ quote, token, initialSelected, mode, contact, directDebitHref = null, agreement = null }: ProposalViewProps) {
  const locked = quote.state === 'accepted' || quote.state === 'declined'
  const [selected, setSelected] = useState<string[]>(initialSelected)
  const [questionPrefill, setQuestionPrefill] = useState<string | null>(null)
  const [acceptOpen, setAcceptOpen] = useState(false)
  const router = useRouter()
  const questionsRef = useRef<HTMLElement>(null)

  const paidItems = quote.items.filter((item) => !item.included)
  const includedItems = quote.items.filter((item) => item.included)
  const optionalItems = quote.items.filter((item) => item.optional)
  const numberOf = useMemo(() => new Map(quote.items.map((item, index) => [item.id, index + 1])), [quote.items])

  const totals = useMemo(() => selectionTotals(quote.items, selected, quote.vat_rate), [quote.items, quote.vat_rate, selected])
  const pricedTotal = paidItems.length
  const pricedChosen = paidItems.filter((item) => totals.counted_ids.includes(item.id)).length
  const animatedTotal = useCountUp(totals.total)
  const animatedMonthly = useCountUp(totals.monthly.total)
  const shape = priceShape(totals.total, totals.monthly.total)
  const termNote = minimumTermNote(agreement?.minimumTermMonths)
  const featureNote = `${pricedChosen} of ${pricedTotal} features`

  // Keep the choice in the URL so a refresh or a forwarded link keeps it.
  useEffect(() => {
    if (mode !== 'live' || locked) return
    const url = new URL(window.location.href)
    url.searchParams.set('sel', selected.join(','))
    window.history.replaceState(null, '', url.toString())
  }, [selected, mode, locked])

  const toggle = useCallback(
    (id: string) => {
      if (locked) return
      setSelected((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]))
    },
    [locked]
  )

  const pdfHref = token
    ? `/api/proposal/${token}/pdf${quote.state === 'accepted' ? '' : `?sel=${encodeURIComponent(selected.join(','))}`}`
    : null

  const askForUpdate = () => {
    setQuestionPrefill(
      `Hi Rob, proposal ${quote.quote_number} has expired. Could you send me an updated quote? I'm interested in: ${paidItems
        .filter((item) => totals.counted_ids.includes(item.id))
        .map((item) => item.title)
        .join(', ')}.`
    )
    questionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const company = quote.prepared_for.company
  const statusPill =
    quote.state === 'accepted' && quote.acceptance
      ? { text: `Accepted by ${quote.acceptance.signer_name} on ${longDate(quote.acceptance.accepted_at)}`, cls: 'bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]' }
      : quote.state === 'expired'
        ? { text: quote.valid_until ? `Expired ${shortDate(quote.valid_until)}` : 'Expired', cls: 'bg-[var(--amber-dim)] text-[color:var(--amber-strong)]' }
        : quote.state === 'declined'
          ? { text: 'Declined. Changed your mind? Get in touch below.', cls: 'bg-[var(--grey-dim)] text-[color:var(--grey-strong)]' }
          : quote.valid_until
            ? { text: `Valid until ${shortDate(quote.valid_until)}`, cls: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' }
            : { text: 'Awaiting your decision', cls: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' }
  const clientNotes = noteLines(quote.client_notes)
  const companyEmail = quote.company.email

  const summary = (
    <SummaryCard
      quote={quote}
      chosen={pricedChosen}
      of={pricedTotal}
      subtotal={totals.subtotal}
      vat={totals.vat_amount}
      total={totals.total}
      monthlySubtotal={totals.monthly.subtotal}
      monthlyVat={totals.monthly.vat_amount}
      termNote={termNote}
      animatedTotal={animatedTotal}
      monthly={totals.monthly.total}
      mode={mode}
      pdfHref={pdfHref}
      directDebitHref={directDebitHref}
      canAccept={quote.state === 'open' && mode === 'live' && totals.priced_count > 0}
      onAskForUpdate={askForUpdate}
      onAccept={() => setAcceptOpen(true)}
      agreement={agreement}
    />
  )

  return (
    <div className="thmock min-h-screen bg-[color:var(--surface)] pb-[calc(9rem+env(safe-area-inset-bottom))] lg:pb-0 print:bg-white print:pb-0">
      {mode === 'preview' ? (
        <div className="sticky top-0 z-40 bg-[color:var(--amber)] px-4 py-2 text-center text-sm font-semibold text-[color:var(--navy)] print:hidden">
          Preview, not yet shared. Accept is disabled.
        </div>
      ) : null}

      {/* 1. Header and quote card, laid out like the client invoice page. */}
      <header className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 sm:pt-12 lg:px-8">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Image src="/logo-icon.svg" alt="" width={32} height={32} priority className="h-8 w-8" />
            <span className="text-sm font-semibold text-[color:var(--text)]">{quote.company.name}</span>
          </div>
          {pdfHref ? (
            <a
              href={pdfHref}
              className={`rounded-pill border border-[color:var(--border)] bg-[var(--bg)] px-4 py-2 text-sm font-medium text-[color:var(--text-2)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--text)] print:hidden ${focusRing}`}
            >
              {quote.state === 'accepted' ? 'Download signed PDF' : 'Download PDF'}
            </a>
          ) : null}
        </div>

        <section className="os-card mt-5 p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="os-label">Quote {quote.quote_number}</p>
              {company ? <p className="mt-1 text-sm text-[color:var(--text-2)]">For {company}</p> : null}
            </div>
            <span role="status" className={`rounded-pill px-3 py-1 text-xs font-semibold ${statusPill.cls}`}>
              {statusPill.text}
            </span>
          </div>

          {quote.prepared_for.contact_first_name ? (
            <p className="mt-6 text-sm text-[color:var(--text-2)]">Hi {quote.prepared_for.contact_first_name}, here&apos;s what we talked about.</p>
          ) : null}
          <h1 className={`${quote.prepared_for.contact_first_name ? 'mt-1' : 'mt-6'} max-w-3xl text-3xl font-bold leading-tight tracking-tight text-[color:var(--text)] sm:text-4xl`}>
            {quote.title}
          </h1>
          {quote.summary ? (
            <p className="mt-4 max-w-[65ch] whitespace-pre-line text-base leading-relaxed text-[color:var(--text-2)]">{quote.summary}</p>
          ) : null}

          <div className="mt-6 flex flex-wrap items-end gap-x-8 gap-y-3 border-t border-[color:var(--border)] pt-5">
            {shape === 'monthly' ? (
              <div>
                <p className="text-sm text-[color:var(--text-2)]">{quote.state === 'accepted' ? 'Monthly fee agreed' : 'Your monthly fee'}</p>
                <p className="mt-1 text-4xl font-bold tabular-nums tracking-tight text-[color:var(--text)] sm:text-5xl">
                  {gbp(animatedMonthly)}
                  <span className="ml-2 text-lg font-semibold tracking-normal text-[color:var(--text-2)] sm:text-xl">a month</span>
                </p>
                <p className="mt-1 text-sm text-[color:var(--text-2)]">
                  {[featureNote, quote.vat_rate > 0 ? `incl. ${gbp(totals.monthly.vat_amount)} VAT` : null, termNote ?? 'No upfront cost'].filter(Boolean).join(', ')}
                </p>
              </div>
            ) : (
              <>
                <div>
                  <p className="text-sm text-[color:var(--text-2)]">
                    {shape === 'both' ? (quote.state === 'accepted' ? 'One-off total agreed' : 'One-off total') : quote.state === 'accepted' ? 'Total agreed' : 'Your total'}
                  </p>
                  <p className="mt-1 text-4xl font-bold tabular-nums tracking-tight text-[color:var(--text)] sm:text-5xl">{gbp(animatedTotal)}</p>
                  <p className="mt-1 text-sm text-[color:var(--text-2)]">
                    {featureNote}
                    {quote.vat_rate > 0 ? `, incl. ${gbp(totals.vat_amount)} VAT` : ''}
                  </p>
                </div>
                {shape === 'both' ? (
                  <div>
                    <p className="text-sm text-[color:var(--text-2)]">Then each month</p>
                    <p className="mt-1 text-4xl font-bold tabular-nums tracking-tight text-[color:var(--text)] sm:text-5xl">
                      {gbp(animatedMonthly)}
                      <span className="ml-2 text-lg font-semibold tracking-normal text-[color:var(--text-2)] sm:text-xl">a month</span>
                    </p>
                    <p className="mt-1 text-sm text-[color:var(--text-2)]">
                      {[quote.vat_rate > 0 ? `incl. ${gbp(totals.monthly.vat_amount)} VAT` : null, termNote ?? 'By Direct Debit'].filter(Boolean).join(', ')}
                    </p>
                  </div>
                ) : null}
              </>
            )}
            <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <div>
                <dt className="text-[color:var(--text-3)]">Issued</dt>
                <dd className="text-[color:var(--text)]">{shortDate(quote.issue_date)}</dd>
              </div>
              {quote.valid_until ? (
                <div>
                  <dt className="text-[color:var(--text-3)]">Valid until</dt>
                  <dd className="text-[color:var(--text)]">{shortDate(quote.valid_until)}</dd>
                </div>
              ) : null}
              {quote.estimated_timeline ? (
                <div>
                  <dt className="text-[color:var(--text-3)]">Timeline</dt>
                  <dd className="text-[color:var(--text)]">{quote.estimated_timeline}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        </section>
      </header>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8 lg:px-8">
        <main className="min-w-0">
          {/* 2. Build your package */}
          <section aria-labelledby="package-heading" className="pt-8">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="package-heading" className="text-xl font-semibold tracking-tight text-[color:var(--text)]">
                  {locked ? 'Your package' : 'Build your package'}
                </h2>
                {!locked && optionalItems.length > 0 ? (
                  <p className="mt-1 text-sm text-[color:var(--text-2)]">
                    Switch features on or off. Your total updates as you go.
                  </p>
                ) : null}
              </div>
              {!locked && optionalItems.length >= 3 ? (
                <div className="flex gap-4 text-sm print:hidden">
                  <button
                    type="button"
                    onClick={() => setSelected(optionalItems.map((item) => item.id))}
                    className={`rounded font-medium text-[color:var(--accent-strong)] hover:underline ${focusRing}`}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelected([])}
                    className={`rounded font-medium text-[color:var(--accent-strong)] hover:underline ${focusRing}`}
                  >
                    Clear
                  </button>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {paidItems.map((item) => (
                <FeatureCard
                  key={item.id}
                  item={item}
                  number={numberOf.get(item.id) ?? 0}
                  selected={selected.includes(item.id)}
                  locked={locked}
                  onToggle={toggle}
                />
              ))}
            </div>

            {includedItems.length > 0 ? (
              <>
                <h3 className="mb-3 mt-8 text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--text-3)]">
                  Included at no charge
                </h3>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {includedItems.map((item) => (
                    <FeatureCard
                      key={item.id}
                      item={item}
                      number={numberOf.get(item.id) ?? 0}
                      selected
                      locked
                      onToggle={toggle}
                    />
                  ))}
                </div>
              </>
            ) : null}
          </section>

          {/* 4. How it works */}
          <section aria-labelledby="how-heading" className="pt-12">
            <h2 id="how-heading" className="mb-5 text-xl font-semibold tracking-tight text-[color:var(--text)]">
              How it works
            </h2>
            <ol className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {STEPS.map((step, index) => (
                <li key={step} className="os-card flex items-center gap-3 p-4">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-dim)] text-sm font-semibold text-[color:var(--accent-strong)]">
                    {index + 1}
                  </span>
                  <span className="text-sm font-medium text-[color:var(--text)]">{step}</span>
                </li>
              ))}
            </ol>
            {quote.payment_terms || quote.estimated_timeline ? (
              <div className="os-card space-y-3 p-5 text-sm text-[color:var(--text-2)]">
                {quote.estimated_timeline ? (
                  <p>
                    <span className="font-semibold text-[color:var(--text)]">Timeline: </span>
                    {quote.estimated_timeline}
                  </p>
                ) : null}
                {quote.payment_terms ? <p className="whitespace-pre-line">{quote.payment_terms}</p> : null}
              </div>
            ) : null}
          </section>

          {/* 5. Good to know */}
          {clientNotes.length > 0 ? (
            <section aria-labelledby="notes-heading" className="pt-12">
              <h2 id="notes-heading" className="mb-5 text-xl font-semibold tracking-tight text-[color:var(--text)]">
                Good to know
              </h2>
              <ul className="os-card space-y-2.5 p-5">
                {clientNotes.map((line, index) => (
                  <li key={index} className="flex gap-2.5 text-sm text-[color:var(--text-2)]">
                    <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--accent)]" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* 6. Questions */}
          <section ref={questionsRef} aria-labelledby="questions-heading" className="scroll-mt-6 pb-12 pt-12 print:hidden">
            <h2 id="questions-heading" className="mb-2 text-xl font-semibold tracking-tight text-[color:var(--text)]">
              Questions?
            </h2>
            <p className="mb-5 text-sm text-[color:var(--text-2)]">
              Ask anything and Rob will reply by email. Or{' '}
              {companyEmail ? (
                <>
                  email{' '}
                  <a href={`mailto:${companyEmail}?subject=${encodeURIComponent(quote.quote_number)}`} className="font-medium text-[color:var(--accent-strong)] underline underline-offset-2">
                    {companyEmail}
                  </a>{' '}
                  or{' '}
                </>
              ) : null}
              call{' '}
              <a href={contact.phoneHref} className="font-medium text-[color:var(--accent-strong)] underline underline-offset-2">
                {contact.phoneLabel}
              </a>
              .
            </p>
            <QuestionForm
              key={questionPrefill ?? 'blank'}
              token={token}
              disabled={mode !== 'live'}
              prefill={questionPrefill}
            />
            {quote.state === 'open' && mode === 'live' && token ? (
              <DeclineLink token={token} onDeclined={() => router.refresh()} />
            ) : null}
          </section>
        </main>

        {/* 3. Summary: sticky card at lg */}
        <aside className="hidden lg:block print:hidden" aria-label="Your total">
          <div className="sticky top-6 pt-8">{summary}</div>
        </aside>
      </div>

      {/* 3. Summary: fixed bar on mobile and tablet */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[color:var(--border)] bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-lg)] backdrop-blur lg:hidden print:hidden">
        <MobileBar
          quote={quote}
          chosen={pricedChosen}
          of={pricedTotal}
          animatedTotal={animatedTotal}
          vat={totals.vat_amount}
          monthly={totals.monthly.total}
          mode={mode}
          pdfHref={pdfHref}
          directDebitHref={directDebitHref}
          canAccept={quote.state === 'open' && mode === 'live' && totals.priced_count > 0}
          onAskForUpdate={askForUpdate}
          onAccept={() => setAcceptOpen(true)}
        />
      </div>

      {token && mode === 'live' && quote.state === 'open' ? (
        <AcceptDialog
          open={acceptOpen}
          token={token}
          quote={quote}
          selected={selected}
          totals={totals}
          agreement={agreement}
          onClose={(accepted) => {
            setAcceptOpen(false)
            // Re-render from the server in the accepted state.
            if (accepted) router.refresh()
          }}
        />
      ) : null}

      {/* Announce total changes once, not on every animation frame. */}
      <p aria-live="polite" className="sr-only">
        {shape === 'monthly'
          ? `${gbp(totals.monthly.total)} a month`
          : `Total ${gbp(totals.total)}${shape === 'both' ? `, then ${gbp(totals.monthly.total)} a month` : ''}`}
        , {pricedChosen} of {pricedTotal} features.
      </p>

      {/* 7. Footer, as on the client invoice page */}
      <footer className="mx-auto max-w-7xl px-4 pb-10 pt-2 text-center text-xs text-[color:var(--text-3)] sm:px-6 lg:px-8">
        {companyEmail ? (
          <p>
            Questions about this quote? Email{' '}
            <a href={`mailto:${companyEmail}?subject=${encodeURIComponent(`Quote ${quote.quote_number}`)}`} className="font-medium text-[color:var(--accent-strong)] underline underline-offset-2">
              {companyEmail}
            </a>
          </p>
        ) : null}
        <p className="mt-2">
          {quote.company.name}
          {quote.company.number ? `, registered in England and Wales, company number ${quote.company.number}` : ''}. Prepared by Rob Harvey.
        </p>
      </footer>
    </div>
  )
}

interface SummaryProps {
  quote: PublicQuote
  chosen: number
  of: number
  animatedTotal: number
  vat: number
  /** Monthly retainer total incl. VAT; 0 when the selection has no monthly lines. */
  monthly: number
  mode: 'live' | 'preview'
  pdfHref: string | null
  directDebitHref: string | null
  canAccept: boolean
  onAskForUpdate: () => void
  onAccept: () => void
  agreement?: ProposalAgreement | null
}

function Actions({ quote, mode, pdfHref, directDebitHref, canAccept, onAskForUpdate, onAccept, compact }: Pick<SummaryProps, 'quote' | 'mode' | 'pdfHref' | 'directDebitHref' | 'canAccept' | 'onAskForUpdate' | 'onAccept'> & { compact?: boolean }) {
  const accepted = quote.state === 'accepted'
  const pdfLabel = accepted ? 'Download signed PDF' : 'Download PDF'
  const pdf = pdfHref ? (
    <a href={pdfHref} className={secondaryButton}>
      {pdfLabel}
    </a>
  ) : (
    <button type="button" disabled className={`${secondaryButton} opacity-60`}>
      {pdfLabel}
    </button>
  )

  let primary: React.ReactNode = null
  if (quote.state === 'expired') {
    primary = (
      <button type="button" onClick={onAskForUpdate} className={primaryButton}>
        Ask for an updated quote
      </button>
    )
  } else if (quote.state === 'open' || mode === 'preview') {
    primary = (
      <button type="button" disabled={!canAccept} onClick={onAccept} className={primaryButton}>
        Accept proposal
      </button>
    )
  }

  if (accepted && directDebitHref) {
    return (
      <div className={compact ? 'grid grid-cols-[1fr_auto] gap-2' : 'space-y-2'}>
        <a href={directDebitHref} className={primaryButton}>
          Set up Direct Debit
        </a>
        {pdfHref ? (
          <a href={pdfHref} className={compact ? `${secondaryButton} px-4` : secondaryButton}>
            {compact ? 'PDF' : pdfLabel}
          </a>
        ) : null}
      </div>
    )
  }
  if (accepted) return <div className={compact ? '' : 'space-y-2'}>{pdfHref ? <a href={pdfHref} className={primaryButton}>{pdfLabel}</a> : pdf}</div>

  return (
    <div className={compact ? 'grid grid-cols-[1fr_auto] gap-2' : 'space-y-2'}>
      {primary}
      {compact ? (
        pdfHref ? (
          <a href={pdfHref} className={`${secondaryButton} px-4`} aria-label="Download PDF">
            PDF
          </a>
        ) : null
      ) : (
        pdf
      )}
    </div>
  )
}

function SummaryCard(props: SummaryProps & { subtotal: number; total: number; monthlySubtotal: number; monthlyVat: number; termNote: string | null }) {
  const { quote, chosen, of, subtotal, vat, animatedTotal, monthly, total, monthlySubtotal, monthlyVat, termNote } = props
  const shape = priceShape(total, monthly)
  const monthlyOnly = shape === 'monthly'
  return (
    <div className="os-card p-5">
      <p className="mb-4 text-sm font-medium text-[color:var(--text-2)]">
        {chosen} of {of} features
      </p>
      <dl className="mb-4 space-y-1.5 border-b border-[color:var(--border)] pb-4 text-sm">
        <div className="flex justify-between">
          <dt className="text-[color:var(--text-2)]">{monthlyOnly ? 'Monthly subtotal' : shape === 'both' ? 'One-off subtotal' : 'Subtotal'}</dt>
          <dd className="tabular-nums text-[color:var(--text)]">{gbp(monthlyOnly ? monthlySubtotal : subtotal)}</dd>
        </div>
        {quote.vat_rate > 0 ? (
          <div className="flex justify-between">
            <dt className="text-[color:var(--text-2)]">VAT ({quote.vat_rate}%)</dt>
            <dd className="tabular-nums text-[color:var(--text)]">{gbp(monthlyOnly ? monthlyVat : vat)}</dd>
          </div>
        ) : null}
      </dl>
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--text-3)]">
        {monthlyOnly ? 'Each month' : shape === 'both' ? 'One-off total' : 'Total'}
      </p>
      <p className={`${shape === 'one_off' ? 'mb-5' : 'mb-2'} text-4xl font-bold tracking-tight tabular-nums text-[color:var(--text)]`}>
        {gbp(monthlyOnly ? monthly : animatedTotal)}
      </p>
      {shape === 'both' ? (
        <p className="mb-2 text-sm font-medium text-[color:var(--text-2)]">Then {gbp(monthly)} a month</p>
      ) : null}
      {shape !== 'one_off' ? (
        <p className="mb-5 text-xs text-[color:var(--text-3)]">
          {monthlyOnly ? 'Nothing to pay upfront. ' : ''}Monthly fees are invoiced each month and paid by Direct Debit.{termNote ? ` ${termNote.replace(/^./, (c) => c.toUpperCase())}.` : ''}
        </p>
      ) : null}
      <Actions {...props} />
      <AgreementNote quote={quote} agreement={props.agreement ?? null} />
    </div>
  )
}

function AgreementNote({ quote, agreement }: { quote: PublicQuote; agreement: ProposalAgreement | null }) {
  if (!agreement) return null
  if (quote.state === 'accepted') {
    return agreement.signedPdfHref ? (
      <a href={agreement.signedPdfHref} className={`${secondaryButton} mt-2`}>
        Download signed agreement
      </a>
    ) : null
  }
  if (quote.state !== 'open') return null
  return (
    <p className="mt-3 text-xs text-[color:var(--text-3)]">
      Accepting includes signing the {agreement.title}, already signed by {agreement.signatoryName} for {quote.company.name}. You can read it in full before you sign.
    </p>
  )
}

function MobileBar(props: SummaryProps) {
  const { quote, chosen, of, vat, animatedTotal, monthly } = props
  const monthlyOnly = monthly > 0 && animatedTotal <= 0
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-2.5 flex items-end justify-between gap-3">
        <p className="text-sm text-[color:var(--text-2)]">
          {chosen} of {of} features
          {quote.vat_rate > 0 ? <span className="block text-xs">incl. {gbp(vat)} VAT</span> : null}
        </p>
        <p className="text-right text-xl font-semibold tracking-tight tabular-nums text-[color:var(--text)]">
          {monthlyOnly ? `${gbp(monthly)} a month` : gbp(animatedTotal)}
          {monthly > 0 && !monthlyOnly ? <span className="block text-xs font-normal text-[color:var(--text-2)]">then {gbp(monthly)} a month</span> : null}
        </p>
      </div>
      <Actions {...props} compact />
    </div>
  )
}
