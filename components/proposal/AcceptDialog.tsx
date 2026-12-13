'use client'

import { useEffect, useId, useRef, useState } from 'react'
import type { PublicQuote, PublicQuoteAcceptance } from '@/lib/types'
import { gbp } from '@/lib/quotes/format'
import type { SelectionTotals } from '@/lib/quotes/selection'
import ContractView from '@/components/contracts/ContractView'
import SignatureImage from '@/components/contracts/SignatureImage'
import SignaturePad from '@/components/contracts/SignaturePad'
import type { RenderedContract } from '@/lib/contracts/types'
import type { ProposalAgreement } from './ProposalView'

interface AcceptDialogProps {
  open: boolean
  onClose: (accepted: boolean) => void
  token: string
  quote: PublicQuote
  selected: string[]
  totals: SelectionTotals
  agreement?: ProposalAgreement | null
}

interface Review {
  contract: RenderedContract
  hash: string
  provider: { name: string; title: string; svg: string | null }
}

const field =
  'w-full rounded-[var(--radius-control)] border border-[color:var(--border-light)] bg-white px-3 py-2.5 text-base text-[color:var(--text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--focus)]'
const label = 'mb-1 block text-sm font-medium text-[color:var(--text)]'
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus)]'

type Phase =
  | { kind: 'form'; error: string | null; stale: boolean }
  | { kind: 'review'; error: string | null }
  | { kind: 'sending'; step: 'form' | 'review' }
  | { kind: 'done'; acceptance: PublicQuoteAcceptance; directDebitUrl: string | null; contractNumber: string | null }

/**
 * Native <dialog> (focus trap, Escape and inert background for free). On a
 * phone it fills the screen and scrolls, so the form stays usable with the
 * keyboard open.
 */
export default function AcceptDialog({ open, onClose, token, quote, selected, totals, agreement = null }: AcceptDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [name, setName] = useState('')
  const [email, setEmail] = useState(agreement?.prefill.email ?? '')
  const [role, setRole] = useState('')
  const [authorised, setAuthorised] = useState(false)
  const [phase, setPhase] = useState<Phase>({ kind: 'form', error: null, stale: false })
  const [legalName, setLegalName] = useState(agreement?.prefill.legal_name ?? '')
  const [companyNumber, setCompanyNumber] = useState(agreement?.prefill.company_number ?? '')
  const [address, setAddress] = useState(agreement?.prefill.address ?? '')
  const [review, setReview] = useState<Review | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const reviewTop = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  const counted = new Set(totals.counted_ids)
  const chosen = quote.items.filter((item) => counted.has(item.id))
  const company = quote.prepared_for.company ?? 'your business'
  const accepted = phase.kind === 'done'

  const details = {
    legal_name: legalName,
    company_number: companyNumber || null,
    address,
    signer_name: name,
    signer_email: email,
    signer_role: role || null,
  }

  /** Step 1 with an agreement: render it for these details and this selection, then show it to sign. */
  async function toReview() {
    setPhase({ kind: 'sending', step: 'form' })
    try {
      const response = await fetch(`/api/proposal/${token}/contract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...details, selected_line_item_ids: selected }),
      })
      const body = (await response.json().catch(() => null)) as
        | { ok: true; contract: RenderedContract; hash: string; provider_signature: Review['provider'] }
        | { error?: string }
        | null
      if (response.ok && body && 'contract' in body) {
        setReview({ contract: body.contract, hash: body.hash, provider: body.provider_signature })
        setPhase({ kind: 'review', error: null })
        requestAnimationFrame(() => reviewTop.current?.scrollIntoView({ block: 'start' }))
        return
      }
      setPhase({ kind: 'form', error: (body && 'error' in body && body.error) || 'Something went wrong. Please try again.', stale: response.status === 409 })
    } catch {
      setPhase({ kind: 'form', error: 'Could not reach the server. Check your connection and try again.', stale: false })
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (agreement && phase.kind === 'form') {
      await toReview()
      return
    }
    const step = phase.kind === 'review' ? 'review' : 'form'
    setPhase({ kind: 'sending', step })
    try {
      const response = await fetch(`/api/proposal/${token}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signer_name: name,
          signer_email: email,
          signer_role: role || null,
          selected_line_item_ids: selected,
          seen_updated_at: quote.updated_at,
          confirm: true,
          ...(agreement && review
            ? {
                contract: {
                  hash: review.hash,
                  legal_name: legalName,
                  company_number: companyNumber || null,
                  address,
                  signature_svg: signature ?? '',
                  agree: true,
                },
              }
            : {}),
        }),
      })
      const body = (await response.json().catch(() => null)) as
        | { ok: true; acceptance: PublicQuoteAcceptance; direct_debit_url?: string | null; contract_number?: string | null }
        | { error?: string; state?: string; contract_changed?: boolean }
        | null
      if (response.ok && body && 'acceptance' in body) {
        setPhase({ kind: 'done', acceptance: body.acceptance, directDebitUrl: body.direct_debit_url ?? null, contractNumber: body.contract_number ?? null })
        return
      }
      const message = (body && 'error' in body && body.error) || 'Something went wrong. Please try again.'
      const contractChanged = Boolean(body && 'contract_changed' in body && body.contract_changed)
      if (step === 'review' && !contractChanged && response.status !== 409) {
        setPhase({ kind: 'review', error: message })
        return
      }
      if (contractChanged) setReview(null)
      setPhase({ kind: 'form', error: message, stale: response.status === 409 && !contractChanged })
    } catch {
      setPhase(step === 'review' ? { kind: 'review', error: 'Could not reach the server. Check your connection and try again.' } : { kind: 'form', error: 'Could not reach the server. Check your connection and try again.', stale: false })
    }
  }

  const reviewing = phase.kind === 'review' || (phase.kind === 'sending' && phase.step === 'review')

  const firstName = name.trim().split(/\s+/)[0] || 'there'

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onClose={() => onClose(accepted)}
      className={`m-0 h-full max-h-none w-full max-w-none bg-transparent p-0 backdrop:bg-[color:var(--navy)]/60 sm:m-auto sm:h-auto sm:max-h-[90vh] ${reviewing ? 'sm:max-w-2xl' : 'sm:max-w-lg'}`}
    >
      <div className="thmock flex h-full flex-col overflow-y-auto bg-white sm:h-auto sm:rounded-[var(--radius-card)]">
        {phase.kind === 'done' ? (
          <div className="p-6 text-center sm:p-8" role="status">
            <span className="mx-auto mb-4 inline-flex h-14 w-14 items-center justify-center rounded-full bg-[color:var(--green-dim)] text-[color:var(--green-strong)]">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-7 w-7">
                <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <h2 id={`${id}-title`} className="mb-2 text-2xl font-bold tracking-tight text-[color:var(--text)]">
              Thanks {firstName}.
            </h2>
            <p className="mb-6 text-sm text-[color:var(--text-2)]">
              Rob will be in touch within one working day to agree a start date. A confirmation{phase.contractNumber ? ' with your signed agreement' : ''} is on its way to {email}.
              {phase.directDebitUrl ? ` The monthly fee of ${gbp(totals.monthly.total)} is paid by Direct Debit: set it up now in about a minute.` : ''}
            </p>
            <div className="space-y-2">
              {phase.directDebitUrl ? (
                <a
                  href={phase.directDebitUrl}
                  className={`inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] bg-[color:var(--accent)] px-5 py-3 text-sm font-semibold text-[color:var(--on-accent)] hover:bg-[color:var(--blue-bright)] ${focusRing}`}
                >
                  Set up Direct Debit
                </a>
              ) : null}
              <a
                href={`/api/proposal/${token}/pdf`}
                className={`inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] px-5 py-3 text-sm font-semibold ${
                  phase.directDebitUrl
                    ? 'border border-[color:var(--border-light)] text-[color:var(--text)] hover:bg-[color:var(--surface-2)]'
                    : 'bg-[color:var(--accent)] text-[color:var(--on-accent)] hover:bg-[color:var(--blue-bright)]'
                } ${focusRing}`}
              >
                Download signed proposal
              </a>
              {phase.contractNumber ? (
                <a
                  href={`/api/proposal/${token}/contract/pdf`}
                  className={`inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] border border-[color:var(--border-light)] px-5 py-3 text-sm font-semibold text-[color:var(--text)] hover:bg-[color:var(--surface-2)] ${focusRing}`}
                >
                  Download signed agreement
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => ref.current?.close()}
                className={`inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] border border-[color:var(--border-light)] px-5 py-3 text-sm font-semibold text-[color:var(--text)] hover:bg-[color:var(--surface-2)] ${focusRing}`}
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-1 flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-[color:var(--border)] px-6 py-4">
              <div>
                {agreement ? (
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--text-3)]">Step {reviewing ? 2 : 1} of 2</p>
                ) : null}
                <h2 id={`${id}-title`} className="text-xl font-bold tracking-tight text-[color:var(--text)]">
                  {reviewing ? 'Review and sign the agreement' : 'Accept proposal'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => ref.current?.close()}
                aria-label="Close"
                className={`-mr-2 rounded-full p-2 text-[color:var(--text-3)] hover:bg-[color:var(--surface-2)] ${focusRing}`}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true" className="h-5 w-5">
                  <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            </div>

            {reviewing && review ? (
              <div className="flex-1 space-y-5 px-6 py-5">
                <div ref={reviewTop} />
                <p className="text-sm text-[color:var(--text-2)]">
                  Read the agreement below. It is already signed by {review.provider.name} for {review.contract.provider.legal_name}. Your signature completes it.
                </p>
                <div className="max-h-[50vh] overflow-y-auto rounded-[var(--radius-control)] border border-[color:var(--border)] bg-white p-4 sm:p-5" tabIndex={0} aria-label="Agreement text">
                  <ContractView doc={review.contract} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-[var(--radius-control)] border border-[color:var(--border)] p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--text-3)]">Signed for {review.contract.provider.legal_name}</p>
                    <div className="mt-1 flex h-16 items-end text-[#0f172a]">
                      <SignatureImage path={review.provider.svg} name={review.provider.name} />
                    </div>
                    <p className="mt-1 text-sm text-[color:var(--text-2)]">
                      {review.provider.name}, {review.provider.title}
                    </p>
                  </div>
                  <div className="rounded-[var(--radius-control)] border border-[color:var(--border)] p-3 text-sm text-[color:var(--text-2)]">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--text-3)]">Signing for {review.contract.client.legal_name}</p>
                    <p className="mt-2 font-semibold text-[color:var(--text)]">{name}</p>
                    {role ? <p>{role}</p> : null}
                    <p>{email}</p>
                  </div>
                </div>
                <SignaturePad onChange={setSignature} label={`Draw your signature, ${firstName}`} />
                <label className="flex items-start gap-3 text-sm text-[color:var(--text-2)]">
                  <input
                    type="checkbox"
                    required
                    checked={agreed}
                    onChange={(e) => setAgreed(e.target.checked)}
                    className="!m-0 mt-0.5 !h-5 !w-5 shrink-0 accent-[color:var(--accent)]"
                  />
                  <span>
                    I have read the {review.contract.title} and agree to it on behalf of {review.contract.client.legal_name}. I agree to sign electronically and that my electronic signature is as binding as a handwritten one.
                  </span>
                </label>
                {phase.kind === 'review' && phase.error ? (
                  <div role="alert" className="rounded-[var(--radius-control)] bg-[color:var(--red-dim)] p-3 text-sm text-[color:var(--red-strong)]">
                    <p>{phase.error}</p>
                  </div>
                ) : null}
              </div>
            ) : (
            <div className="flex-1 space-y-5 px-6 py-5">
              <div className="rounded-[var(--radius-control)] bg-[color:var(--surface)] p-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-[color:var(--text-3)]">You are accepting</p>
                <ul className="mb-3 space-y-1 text-sm text-[color:var(--text-2)]">
                  {chosen.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3">
                      <span>{item.title}</span>
                      <span className="shrink-0 tabular-nums">{item.included ? 'Included' : `${gbp(item.line_total)}${item.monthly ? ' a month' : ''}`}</span>
                    </li>
                  ))}
                </ul>
                {quote.vat_rate > 0 ? (
                  <p className="flex justify-between text-sm text-[color:var(--text-2)]">
                    <span>VAT ({quote.vat_rate}%)</span>
                    <span className="tabular-nums">{gbp(totals.vat_amount)}</span>
                  </p>
                ) : null}
                {totals.total > 0 || totals.monthly.total <= 0 ? (
                  <p className="flex justify-between border-t border-[color:var(--border)] pt-2 text-base font-semibold text-[color:var(--text)]">
                    <span>{totals.monthly.total > 0 ? 'One-off total' : 'Total'}</span>
                    <span className="tabular-nums">{gbp(totals.total)}</span>
                  </p>
                ) : null}
                {totals.monthly.total > 0 ? (
                  <p className="flex justify-between border-t border-[color:var(--border)] pt-2 text-base font-semibold text-[color:var(--text)]">
                    <span>Each month, by Direct Debit</span>
                    <span className="tabular-nums">{gbp(totals.monthly.total)}</span>
                  </p>
                ) : null}
              </div>

              {agreement ? (
                <fieldset className="space-y-4">
                  <legend className="mb-1 text-sm font-semibold text-[color:var(--text)]">Business details for the agreement</legend>
                  <div>
                    <label htmlFor={`${id}-legal`} className={label}>
                      Business or legal name
                    </label>
                    <input id={`${id}-legal`} required minLength={2} maxLength={200} autoComplete="organization" value={legalName} onChange={(e) => setLegalName(e.target.value)} className={field} />
                    <p className="mt-1 text-xs text-[color:var(--text-3)]">As registered, for example &quot;Add Shutters Ltd&quot;, or your own name if you trade as a sole trader.</p>
                  </div>
                  <div>
                    <label htmlFor={`${id}-number`} className={label}>
                      Company number <span className="font-normal text-[color:var(--text-3)]">(if a limited company)</span>
                    </label>
                    <input id={`${id}-number`} maxLength={40} value={companyNumber} onChange={(e) => setCompanyNumber(e.target.value)} className={field} />
                  </div>
                  <div>
                    <label htmlFor={`${id}-address`} className={label}>
                      Business address
                    </label>
                    <textarea id={`${id}-address`} required minLength={5} maxLength={400} rows={2} autoComplete="street-address" value={address} onChange={(e) => setAddress(e.target.value)} className={field} />
                  </div>
                </fieldset>
              ) : null}
              <div>
                <label htmlFor={`${id}-name`} className={label}>
                  Full name
                </label>
                <input id={`${id}-name`} required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className={field} />
              </div>
              <div>
                <label htmlFor={`${id}-email`} className={label}>
                  Email
                </label>
                <input id={`${id}-email`} type="email" required maxLength={200} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
              </div>
              <div>
                <label htmlFor={`${id}-role`} className={label}>
                  Role <span className="font-normal text-[color:var(--text-3)]">(optional)</span>
                </label>
                <input id={`${id}-role`} maxLength={120} autoComplete="organization-title" value={role} onChange={(e) => setRole(e.target.value)} className={field} />
              </div>
              <label className="flex items-start gap-3 text-sm text-[color:var(--text-2)]">
                <input
                  type="checkbox"
                  required
                  checked={authorised}
                  onChange={(e) => setAuthorised(e.target.checked)}
                  // ! beats the OS-wide unlayered 44px-target rule (.thmock input[type=checkbox],
                  // margin -10px), which pulled this box past the card's left edge on phones.
                  className="!m-0 mt-0.5 !h-5 !w-5 shrink-0 accent-[color:var(--accent)]"
                />
                <span>I&apos;m authorised to accept this on behalf of {company}.</span>
              </label>

              {phase.kind === 'form' && phase.error ? (
                <div role="alert" className="rounded-[var(--radius-control)] bg-[color:var(--red-dim)] p-3 text-sm text-[color:var(--red-strong)]">
                  <p>{phase.error}</p>
                  {phase.stale ? (
                    <button type="button" onClick={() => window.location.reload()} className={`mt-2 font-semibold underline ${focusRing}`}>
                      Refresh now
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
            )}

            <div className="sticky bottom-0 border-t border-[color:var(--border)] bg-white px-6 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              <div className={reviewing ? 'grid grid-cols-[auto_1fr] gap-2' : ''}>
                {reviewing ? (
                  <button
                    type="button"
                    onClick={() => setPhase({ kind: 'form', error: null, stale: false })}
                    disabled={phase.kind === 'sending'}
                    className={`inline-flex items-center justify-center rounded-[var(--radius-pill)] border border-[color:var(--border-light)] px-5 py-3 text-sm font-semibold text-[color:var(--text)] hover:bg-[color:var(--surface-2)] ${focusRing}`}
                  >
                    Back
                  </button>
                ) : null}
                <button
                  type="submit"
                  disabled={phase.kind === 'sending' || !authorised || (reviewing && (!agreed || !signature))}
                  className={`inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] bg-[color:var(--accent)] px-5 py-3 text-sm font-semibold text-[color:var(--on-accent)] hover:bg-[color:var(--blue-bright)] disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`}
                >
                  {phase.kind === 'sending'
                    ? reviewing
                      ? 'Signing…'
                      : agreement
                        ? 'Preparing the agreement…'
                        : 'Confirming…'
                    : reviewing
                      ? 'Sign and accept'
                      : agreement
                        ? 'Continue to the agreement'
                        : 'Accept and confirm'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </dialog>
  )
}
