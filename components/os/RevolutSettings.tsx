'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { SettingsRow } from '@/components/os/settings/SettingsCard'

type PostKind = 'sync' | 'webhook' | 'merchant-webhook'

function usePost() {
  const router = useRouter()
  const [busy, setBusy] = useState<PostKind | null>(null)
  async function post(kind: PostKind, done: (data: Record<string, unknown>) => string) {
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
  return { busy, post }
}

/** The Revolut Business bank feed: sync, webhook, last run. Sits inside a settings card. */
export function RevolutConnection({
  configured,
  webhookRegistered,
  lastSyncedAt,
  lastSyncError,
  receiptsNote,
}: {
  configured: boolean
  webhookRegistered: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
  receiptsNote: string | null
}) {
  const { busy, post } = usePost()

  if (!configured) {
    return (
      <p className="rounded-control border border-[color:var(--border)] bg-[var(--surface-2)] p-3 text-sm text-[color:var(--text-2)]">
        Set <code>REVOLUT_API_KEY</code> and <code>REVOLUT_SIGNING_PRIVATE_KEY</code> in Vercel, then redeploy. Steps are in <code>docs/revolut-setup.md</code>.
      </p>
    )
  }

  return (
    <div>
      {lastSyncError ? (
        <p className="mb-4 rounded-control border border-[color:var(--amber)] bg-[var(--amber-dim)] p-3 text-sm text-[var(--amber-strong)]">{lastSyncError}</p>
      ) : null}
      <SettingsRow
        title="Transactions"
        description={`${lastSyncedAt ? `Last synced ${new Date(lastSyncedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Not synced yet.'}${receiptsNote ? ` ${receiptsNote}` : ''}`}
        control={
          <>
            <Link href="/expenses/bank" className="btn btn-ghost btn-sm">
              Open bank feed
            </Link>
            <button type="button" disabled={busy !== null} onClick={() => post('sync', (d) => `Synced ${Number(d.transactions ?? 0)} transactions.`)} className="btn btn-secondary btn-sm">
              {busy === 'sync' ? 'Syncing…' : 'Sync now'}
            </button>
          </>
        }
      />
      <SettingsRow
        title={`Live updates: ${webhookRegistered ? 'On' : 'Off'}`}
        description={webhookRegistered ? 'Payments arrive as they happen.' : 'Without the webhook the feed syncs hourly.'}
        control={
          <button type="button" disabled={busy !== null} onClick={() => post('webhook', () => 'Webhook registered. Payments now arrive as they happen.')} className="btn btn-ghost btn-sm">
            {busy === 'webhook' ? 'Registering…' : webhookRegistered ? 'Re-register' : 'Turn on'}
          </button>
        }
      />
    </div>
  )
}

/** Whether client invoices offer card payment, and the card webhook. Sits inside a settings card. */
export function CardPaymentsControl({
  merchantConfigured,
  merchantWebhookRegistered,
  cardPaymentsDefault,
  stripeConfigured = false,
}: {
  merchantConfigured: boolean
  merchantWebhookRegistered: boolean
  cardPaymentsDefault: boolean
  /** Stripe is set up: it takes card payments, with Revolut as the fallback. */
  stripeConfigured?: boolean
}) {
  const router = useRouter()
  const { busy, post } = usePost()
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

  return (
    <div>
      <SettingsRow
        title="Bank transfer"
        description="Always offered first, on the online invoice, the PDF and the email. Money lands straight in the account set in Banking."
        control={<span className="status-badge no-dot status-green">Always on</span>}
      />
      {merchantConfigured || stripeConfigured ? (
        <>
          <SettingsRow
            title="Card payment"
            description={
              cardPaymentsDefault
                ? stripeConfigured
                  ? 'Clients also see Pay by card, after bank transfer and before PayPal. Stripe takes the card, with Apple Pay and Google Pay. Any single invoice can turn it off.'
                  : 'Clients also see Pay by card. Card money settles through the Revolut merchant account. Any single invoice can turn it off.'
                : 'Off by default. Any single invoice can still be set to offer card.'
            }
            control={
              <button
                type="button"
                role="switch"
                aria-checked={cardPaymentsDefault}
                aria-label="Offer card payment on invoices"
                disabled={savingCard}
                onClick={() => void setCardDefault(!cardPaymentsDefault)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-pill border transition disabled:opacity-60 ${
                  cardPaymentsDefault ? 'border-[color:var(--accent)] bg-[var(--accent)]' : 'border-[color:var(--border-light)] bg-[var(--surface-3)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-5 w-5 rounded-pill bg-white shadow-[var(--shadow-sm)] transition ${cardPaymentsDefault ? 'translate-x-5' : 'translate-x-0.5'}`}
                />
              </button>
            }
          />
          {merchantConfigured ? (
            <SettingsRow
            title={`${stripeConfigured ? 'Revolut card (fallback) updates' : 'Card payment updates'}: ${merchantWebhookRegistered ? 'On' : 'Off'}`}
            description={
              merchantWebhookRegistered
                ? 'Card links on invoices and quotes update as soon as the client pays.'
                : 'Without the webhook, use Check status on a link to see whether it has been paid.'
            }
            control={
              <button type="button" disabled={busy !== null} onClick={() => post('merchant-webhook', () => 'Card payment webhook registered.')} className="btn btn-ghost btn-sm">
                {busy === 'merchant-webhook' ? 'Registering…' : merchantWebhookRegistered ? 'Re-register' : 'Turn on'}
              </button>
            }
            />
          ) : null}
        </>
      ) : (
        <SettingsRow
          title="Card payment"
          description={
            <>
              Set <code>STRIPE_SECRET_KEY</code> in Vercel to offer card, Apple Pay and Google Pay on invoices. Steps are in <code>docs/stripe-setup.md</code>.
            </>
          }
          control={<span className="status-badge no-dot status-grey">Not set up</span>}
        />
      )}
    </div>
  )
}
