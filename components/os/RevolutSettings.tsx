'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'

export default function RevolutSettings({
  configured,
  sandbox,
  webhookRegistered,
  lastSyncedAt,
  lastSyncError,
  receiptsNote,
  merchantConfigured,
  merchantWebhookRegistered,
  cardPaymentsDefault,
}: {
  configured: boolean
  sandbox: boolean
  webhookRegistered: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
  receiptsNote: string | null
  merchantConfigured: boolean
  merchantWebhookRegistered: boolean
  cardPaymentsDefault: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<'sync' | 'webhook' | 'merchant-webhook' | null>(null)

  async function post(kind: 'sync' | 'webhook' | 'merchant-webhook', done: (data: Record<string, unknown>) => string) {
    setBusy(kind)
    try {
      const res = await fetch(`/api/bank/${kind}`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok) toast.error(typeof data.error === 'string' ? data.error : 'Request failed')
      else {
        toast.success(done(data))
        router.refresh()
      }
    } finally {
      setBusy(null)
    }
  }

  const [savingCard, setSavingCard] = useState(false)

  async function setCardDefault(enabled: boolean) {
    setSavingCard(true)
    try {
      const res = await fetch('/api/bank/card-payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) toast.error(data.error ?? 'Could not save')
      else {
        toast.success(enabled ? 'Card payment is offered on invoices.' : 'Invoices are bank transfer only.')
        router.refresh()
      }
    } finally {
      setSavingCard(false)
    }
  }

  const connected = configured && Boolean(lastSyncedAt) && !lastSyncError
  const pill = !configured
    ? { text: 'Not configured', cls: 'bg-[var(--surface-2)] text-[var(--text-2)]' }
    : connected
      ? { text: sandbox ? 'Connected (sandbox)' : 'Connected', cls: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' }
      : { text: lastSyncError ? 'Sync failing' : 'Not synced yet', cls: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]' }

  return (
    <section className="os-card p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="os-eyebrow">Banking</p>
          <h2 className="mt-2 os-section-title">Revolut Business</h2>
        </div>
        <span className={`rounded-pill px-3 py-1 text-xs font-semibold ${pill.cls}`}>{pill.text}</span>
      </div>

      <p className="mt-3 text-sm text-[color:var(--text-2)]">
        Matches money received to open invoices, feeds card and outgoing payments into expenses for review, and shows live balances on the dashboard.
      </p>

      {!configured ? (
        <p className="mt-4 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-3 text-sm text-[color:var(--text-2)]">
          Set <code>REVOLUT_API_KEY</code> and <code>REVOLUT_SIGNING_PRIVATE_KEY</code> in Vercel, then redeploy. Steps are in <code>docs/revolut-setup.md</code>.
        </p>
      ) : (
        <>
          {lastSyncError ? (
            <p className="mt-4 rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] p-3 text-sm text-[var(--amber-strong)]">{lastSyncError}</p>
          ) : null}
          {receiptsNote ? <p className="mt-4 text-sm text-[color:var(--text-2)]">{receiptsNote}</p> : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy !== null} onClick={() => post('sync', (d) => `Synced ${Number(d.transactions ?? 0)} transactions.`)} className="btn btn-primary">
              {busy === 'sync' ? 'Syncing...' : 'Sync now'}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => post('webhook', () => 'Webhook registered. Payments now arrive as they happen.')} className="btn btn-ghost">
              {busy === 'webhook' ? 'Registering...' : webhookRegistered ? 'Re-register webhook' : 'Register webhook'}
            </button>
            <Link href="/expenses/bank" className="btn btn-ghost">
              Open bank feed
            </Link>
          </div>
          <p className="mt-3 text-xs text-[color:var(--text-3)]">
            {lastSyncedAt ? `Last synced ${new Date(lastSyncedAt).toLocaleString('en-GB')}.` : 'Not synced yet.'}{' '}
            {webhookRegistered ? 'Webhook on.' : 'Webhook off: syncing hourly only.'}
          </p>
        </>
      )}

      <div className="mt-6 border-t border-[color:var(--border)] pt-4">
        <p className="text-sm font-medium text-[color:var(--text)]">Card payments</p>
        {merchantConfigured ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-card border border-[color:var(--border)] p-4">
            <div>
              <p className="text-sm font-medium text-[color:var(--text)]">
                Offer card payment on invoices: {cardPaymentsDefault ? 'On' : 'Off'}
              </p>
              <p className="mt-1 text-xs text-[color:var(--text-3)]">
                {cardPaymentsDefault
                  ? 'Clients see Pay by card on the online invoice as well as bank transfer. Card money settles through the merchant account.'
                  : 'Clients see bank transfer only, which lands straight in the account. Any single invoice can still be set to offer card.'}
              </p>
            </div>
            <button type="button" disabled={savingCard} onClick={() => void setCardDefault(!cardPaymentsDefault)} className="btn btn-ghost">
              {savingCard ? 'Saving...' : cardPaymentsDefault ? 'Turn off' : 'Turn on'}
            </button>
          </div>
        ) : null}
        {merchantConfigured ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => post('merchant-webhook', () => 'Card payment webhook registered.')}
              className="btn btn-ghost"
            >
              {busy === 'merchant-webhook' ? 'Registering...' : merchantWebhookRegistered ? 'Re-register card webhook' : 'Register card webhook'}
            </button>
            <span className="text-xs text-[color:var(--text-3)]">
              {merchantWebhookRegistered
                ? 'Card links on invoices and quotes update as soon as the client pays.'
                : 'Webhook off: use Check status on a link to see whether it has been paid.'}
            </span>
          </div>
        ) : (
          <p className="mt-2 text-sm text-[color:var(--text-2)]">
            Set <code>REVOLUT_MERCHANT_SECRET_KEY</code> in Vercel to create pay-by-card links on invoices and quotes.
          </p>
        )}
      </div>
    </section>
  )
}
