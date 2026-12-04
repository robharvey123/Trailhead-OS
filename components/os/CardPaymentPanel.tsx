'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { formatCurrencyWithCode } from '@/lib/format'
import type { CardPaymentLink } from '@/lib/types'

const OPEN = ['pending', 'processing', 'authorised']

const STATE_LABEL: Record<string, { text: string; cls: string }> = {
  pending: { text: 'Awaiting payment', cls: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]' },
  processing: { text: 'Processing', cls: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]' },
  authorised: { text: 'Authorised', cls: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]' },
  completed: { text: 'Paid', cls: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' },
  cancelled: { text: 'Cancelled', cls: 'bg-[var(--surface-2)] text-[var(--text-2)]' },
  failed: { text: 'Failed', cls: 'bg-[var(--surface-2)] text-[var(--text-2)]' },
}

/**
 * Pay-by-card links (Revolut) for one invoice or quote. An invoice link is
 * always for the outstanding balance; a quote link can be a deposit.
 */
export default function CardPaymentPanel({
  entityType,
  entityId,
  defaultAmount,
  currency = 'GBP',
  disabledReason,
}: {
  entityType: 'invoice' | 'quote'
  entityId: string
  /** Quote total, shown as the default deposit amount. Ignored for invoices. */
  defaultAmount?: number
  currency?: string
  disabledReason?: string | null
}) {
  const router = useRouter()
  const [links, setLinks] = useState<CardPaymentLink[]>([])
  const [configured, setConfigured] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [amount, setAmount] = useState(defaultAmount != null ? defaultAmount.toFixed(2) : '')

  const load = useCallback(async () => {
    const res = await fetch(`/api/card-links?entity_type=${entityType}&entity_id=${entityId}`)
    if (res.ok) {
      const data = (await res.json()) as { configured: boolean; links: CardPaymentLink[] }
      setLinks(data.links)
      setConfigured(data.configured)
    }
    setLoaded(true)
  }, [entityType, entityId])

  useEffect(() => {
    void load()
  }, [load])

  async function post(body: Record<string, unknown>, done: string) {
    setBusy(true)
    try {
      const res = await fetch('/api/card-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity_type: entityType, entity_id: entityId, ...body }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; links?: CardPaymentLink[] }
      if (!res.ok) {
        toast.error(data.error ?? 'Something went wrong')
        return
      }
      setLinks(data.links ?? [])
      toast.success(done)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Card link copied')
    } catch {
      toast.error('Could not copy the link')
    }
  }

  const open = links.find((l) => OPEN.includes(l.state))
  const history = links.filter((l) => l !== open && l.state !== 'cancelled')

  return (
    <div className="os-card p-6">
      <h2 className="os-section-title">Pay by card</h2>
      {!loaded ? (
        <p className="mt-4 text-sm text-[color:var(--text-3)]">Loading...</p>
      ) : !configured ? (
        <p className="mt-4 text-sm text-[color:var(--text-2)]">
          Card payments through Revolut are not set up yet. Steps are in <code>docs/revolut-setup.md</code>.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {open ? (
            <div className="rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium text-[color:var(--text)]">{formatCurrencyWithCode(open.amount, open.currency)}</p>
                <span className={`rounded-pill px-3 py-1 text-xs font-semibold ${(STATE_LABEL[open.state] ?? STATE_LABEL.pending).cls}`}>
                  {(STATE_LABEL[open.state] ?? STATE_LABEL.pending).text}
                </span>
              </div>
              <p className="mt-2 break-all text-xs text-[color:var(--text-2)]">{open.checkout_url}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void copy(open.checkout_url)} className="btn btn-ghost">
                  Copy link
                </button>
                <button type="button" disabled={busy} onClick={() => void post({ action: 'refresh' }, 'Status checked.')} className="btn btn-ghost">
                  {busy ? 'Checking...' : 'Check status'}
                </button>
              </div>
            </div>
          ) : null}

          {disabledReason ? (
            <p className="text-sm text-[color:var(--text-2)]">{disabledReason}</p>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              {entityType === 'quote' ? (
                <label className="space-y-1 text-sm">
                  <span className="field-label">Amount ({currency})</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="os-input w-36 px-3 py-2 text-sm"
                  />
                </label>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => void post(entityType === 'quote' ? { amount } : {}, 'Card link ready.')}
                className="btn btn-ghost"
              >
                {busy ? 'Working...' : open ? 'New link for current amount' : 'Create card link'}
              </button>
            </div>
          )}
          <p className="text-xs text-[color:var(--text-3)]">
            {entityType === 'invoice'
              ? 'Clients can already pay by card from the online invoice. Use this for a direct checkout link for the outstanding balance. Payment is recorded on the invoice automatically.'
              : 'Use the full total or a deposit. Send the link to the client; this panel shows when it is paid.'}
          </p>

          {history.length > 0 ? (
            <ul className="space-y-2 border-t border-[color:var(--border)] pt-4 text-sm">
              {history.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3">
                  <span className="text-[color:var(--text-2)]">
                    {formatCurrencyWithCode(l.amount, l.currency)}
                    {l.paid_at ? `, ${new Date(l.paid_at).toLocaleDateString('en-GB')}` : ''}
                  </span>
                  <span className={`rounded-pill px-3 py-1 text-xs font-semibold ${(STATE_LABEL[l.state] ?? STATE_LABEL.failed).cls}`}>
                    {(STATE_LABEL[l.state] ?? { text: l.state }).text}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  )
}
