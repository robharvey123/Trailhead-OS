'use client'

import Image from 'next/image'
import { useState } from 'react'
import type { RenderedContract } from '@/lib/contracts/types'
import ContractView from './ContractView'
import SignatureImage from './SignatureImage'
import SignaturePad from './SignaturePad'

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus)]'
const primaryButton = `inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] bg-[color:var(--accent)] px-5 py-3 text-sm font-semibold text-[color:var(--on-accent)] transition-colors hover:bg-[color:var(--blue-bright)] disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`
const secondaryButton = `inline-flex w-full items-center justify-center rounded-[var(--radius-pill)] border border-[color:var(--border-light)] bg-white px-5 py-3 text-sm font-semibold text-[color:var(--text)] transition-colors hover:bg-[color:var(--surface-2)] ${focusRing}`
const field =
  'w-full rounded-[var(--radius-control)] border border-[color:var(--border-light)] bg-white px-3 py-2.5 text-base text-[color:var(--text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--focus)]'

interface Props {
  token: string
  doc: RenderedContract
  hash: string
  number: string
  provider: { name: string; title: string; svg: string | null }
  signed: { name: string; svg: string | null; at: string } | null
}

function longDate(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }).format(new Date(iso))
}

/** The standalone signing page: read the agreement, then sign beside Rob's signature. */
export default function ContractSignView({ token, doc, hash, number, provider, signed }: Props) {
  const [name, setName] = useState(doc.client.signatory_name ?? '')
  const [role, setRole] = useState(doc.client.signatory_role ?? '')
  const [signature, setSignature] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [state, setState] = useState<{ kind: 'idle' | 'sending' } | { kind: 'error'; message: string } | { kind: 'done'; at: string }>({ kind: 'idle' })

  const done = signed ? { name: signed.name, svg: signed.svg, at: signed.at } : state.kind === 'done' ? { name, svg: signature, at: state.at } : null

  async function sign(event: React.FormEvent) {
    event.preventDefault()
    setState({ kind: 'sending' })
    try {
      const response = await fetch(`/api/contract/${token}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hash, signer_name: name, signer_role: role || null, signature_svg: signature ?? '', agree: true }),
      })
      const body = (await response.json().catch(() => null)) as { ok?: boolean; signed_at?: string; error?: string } | null
      if (response.ok && body?.ok) {
        setState({ kind: 'done', at: body.signed_at ?? new Date().toISOString() })
        window.scrollTo({ top: 0, behavior: 'smooth' })
        return
      }
      setState({ kind: 'error', message: body?.error ?? 'Something went wrong. Please try again.' })
    } catch {
      setState({ kind: 'error', message: 'Could not reach the server. Check your connection and try again.' })
    }
  }

  return (
    <div className="thmock min-h-screen bg-[color:var(--surface)] pb-16">
      <header className="mx-auto max-w-3xl px-4 pt-8 sm:px-6 sm:pt-12">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Image src="/logo-icon.svg" alt="" width={32} height={32} priority className="h-8 w-8" />
            <span className="text-sm font-semibold text-[color:var(--text)]">{doc.provider.legal_name}</span>
          </div>
          <a
            href={`/api/contract/${token}/pdf`}
            className={`rounded-pill border border-[color:var(--border)] bg-[var(--bg)] px-4 py-2 text-sm font-medium text-[color:var(--text-2)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--text)] ${focusRing}`}
          >
            {done ? 'Download signed PDF' : 'Download PDF'}
          </a>
        </div>

        <section className="os-card mt-5 p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="os-label">Agreement {number}</p>
            <span
              role="status"
              className={`rounded-pill px-3 py-1 text-xs font-semibold ${done ? 'bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]' : 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'}`}
            >
              {done ? `Signed by ${done.name} on ${longDate(done.at)}` : 'Ready to sign'}
            </span>
          </div>
          <h1 className="mt-6 text-3xl font-bold leading-tight tracking-tight text-[color:var(--text)]">{doc.title}</h1>
          <p className="mt-3 text-base text-[color:var(--text-2)]">
            {done
              ? `Signed by both parties. A copy with its signing certificate has been emailed to ${doc.client.email ?? 'you'}.`
              : `Between ${doc.provider.legal_name} and ${doc.client.legal_name}. ${provider.name} has already signed for ${doc.provider.legal_name}. Read it below, then sign at the bottom.`}
          </p>
        </section>
      </header>

      <main className="mx-auto mt-6 max-w-3xl space-y-6 px-4 sm:px-6">
        <section className="os-card p-6 sm:p-8">
          <ContractView doc={doc} />
        </section>

        <section className="os-card p-6 sm:p-8">
          <h2 className="text-lg font-bold text-[color:var(--text)]">Signatures</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-[var(--radius-control)] border border-[color:var(--border)] p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--text-3)]">Signed for {doc.provider.legal_name}</p>
              <div className="mt-2 flex h-16 items-end text-[#0f172a]">
                <SignatureImage path={provider.svg} name={provider.name} />
              </div>
              <p className="mt-1 text-sm text-[color:var(--text-2)]">
                {provider.name}
                {provider.title ? `, ${provider.title}` : ''}
              </p>
            </div>
            {done ? (
              <div className="rounded-[var(--radius-control)] border border-[color:var(--border)] p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[color:var(--text-3)]">Signed for {doc.client.legal_name}</p>
                <div className="mt-2 flex h-16 items-end text-[#0f172a]">
                  <SignatureImage path={done.svg} name={done.name} />
                </div>
                <p className="mt-1 text-sm text-[color:var(--text-2)]">
                  {done.name}, {longDate(done.at)}
                </p>
              </div>
            ) : null}
          </div>

          {!done ? (
            <form onSubmit={sign} className="mt-6 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-[color:var(--text)]">
                  Your full name
                  <input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className={`${field} mt-1`} />
                </label>
                <label className="block text-sm font-medium text-[color:var(--text)]">
                  Role <span className="font-normal text-[color:var(--text-3)]">(optional)</span>
                  <input maxLength={120} autoComplete="organization-title" value={role} onChange={(e) => setRole(e.target.value)} className={`${field} mt-1`} />
                </label>
              </div>
              <SignaturePad onChange={setSignature} />
              <label className="flex items-start gap-3 text-sm text-[color:var(--text-2)]">
                <input type="checkbox" required checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="!m-0 mt-0.5 !h-5 !w-5 shrink-0 accent-[color:var(--accent)]" />
                <span>
                  I am authorised to sign for {doc.client.legal_name}. I have read the {doc.title} and agree to it. I agree to sign electronically and that my electronic signature is as binding as a handwritten one.
                </span>
              </label>
              {state.kind === 'error' ? (
                <div role="alert" className="rounded-[var(--radius-control)] bg-[color:var(--red-dim)] p-3 text-sm text-[color:var(--red-strong)]">
                  {state.message}
                </div>
              ) : null}
              <button type="submit" disabled={state.kind === 'sending' || !agreed || !signature} className={primaryButton}>
                {state.kind === 'sending' ? 'Signing…' : 'Sign agreement'}
              </button>
            </form>
          ) : (
            <a href={`/api/contract/${token}/pdf`} className={`${secondaryButton} mt-6`}>
              Download signed PDF
            </a>
          )}
        </section>

        <p className="text-center text-xs text-[color:var(--text-3)]">
          {doc.provider.legal_name}
          {doc.provider.company_number ? `, registered in England and Wales, company number ${doc.provider.company_number}` : ''}. Questions? Email{' '}
          <a href={`mailto:${doc.provider.email ?? 'rob@trailheadholdings.uk'}`} className="underline">
            {doc.provider.email ?? 'rob@trailheadholdings.uk'}
          </a>
          .
        </p>
      </main>
    </div>
  )
}
