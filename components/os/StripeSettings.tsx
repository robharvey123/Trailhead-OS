'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { SettingsRow } from '@/components/os/settings/SettingsCard'

function NotSetUp() {
  return (
    <p className="rounded-control border border-[color:var(--border)] bg-[var(--surface-2)] p-3 text-sm text-[color:var(--text-2)]">
      Set <code>STRIPE_SECRET_KEY</code> and <code>STRIPE_WEBHOOK_SECRET</code> in Vercel, then redeploy. Steps are in <code>docs/stripe-setup.md</code>.
    </p>
  )
}

/** The Stripe balance as a bank feed: sync and last run. Sits inside a settings card on Banking. */
export function StripeConnection({
  mode,
  webhookConfigured,
  lastSyncedAt,
  lastSyncError,
}: {
  mode: 'live' | 'test' | null
  webhookConfigured: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function sync() {
    setBusy(true)
    try {
      const res = await fetch('/api/bank/stripe/sync', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok) toast.error(typeof data.error === 'string' ? data.error : 'Sync failed')
      else {
        const paired = Number(data.payoutsPaired ?? 0)
        toast.success(`Synced ${Number(data.transactions ?? 0)} Stripe transactions.${paired > 0 ? ` ${paired} payouts paired with the bank.` : ''}`)
        router.refresh()
      }
    } finally {
      setBusy(false)
    }
  }

  if (!mode) return <NotSetUp />

  return (
    <div>
      {lastSyncError ? (
        <p className="mb-4 rounded-control border border-[color:var(--amber)] bg-[var(--amber-dim)] p-3 text-sm text-[var(--amber-strong)]">{lastSyncError}</p>
      ) : null}
      <SettingsRow
        title="Transactions"
        description={
          mode === 'test'
            ? 'Test keys: test payments never go into Books. The feed starts once live keys are in.'
            : `${
                lastSyncedAt ? `Last synced ${new Date(lastSyncedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Not synced yet.'
              } Syncs hourly. Card payments come in gross with Stripe's fee booked to bank charges; payouts pair with the Revolut line.`
        }
        control={
          <>
            <Link href="/expenses/bank" className="btn btn-ghost btn-sm">
              Open bank feed
            </Link>
            <button type="button" disabled={busy} onClick={() => void sync()} className="btn btn-secondary btn-sm">
              {busy ? 'Syncing…' : 'Sync now'}
            </button>
          </>
        }
      />
      <SettingsRow
        title={`Payment updates: ${webhookConfigured ? 'On' : 'Off'}`}
        description={
          webhookConfigured
            ? 'Invoices paid by card are marked paid as soon as Stripe confirms.'
            : 'Set STRIPE_WEBHOOK_SECRET in Vercel. Without it, a payment is still recorded when the client returns to the invoice, or on the hourly sync.'
        }
        control={<span className={`status-badge no-dot ${webhookConfigured ? 'status-green' : 'status-grey'}`}>{webhookConfigured ? 'On' : 'Off'}</span>}
      />
    </div>
  )
}

/** Whether clients are sent to Stripe for card payment. Sits in "How clients pay" on Settings, Invoicing. */
export function StripeCheckoutControl({ mode, enabled, revolutFallback }: { mode: 'live' | 'test' | null; enabled: boolean; revolutFallback: boolean }) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)

  async function setEnabled(next: boolean) {
    setSaving(true)
    try {
      const res = await fetch('/api/bank/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) toast.error(data.error ?? 'Could not save')
      else {
        toast.success(next ? 'Clients now pay by card through Stripe.' : 'Stripe card checkout is back to you only.')
        router.refresh()
      }
    } finally {
      setSaving(false)
    }
  }

  if (!mode) {
    return (
      <SettingsRow
        title="Stripe"
        description={
          <>
            Set <code>STRIPE_SECRET_KEY</code> in Vercel to take cards, Apple Pay and Google Pay through Stripe.
          </>
        }
        control={<span className="status-badge no-dot status-grey">Not set up</span>}
      />
    )
  }

  const fallback = revolutFallback ? 'Clients keep Revolut card checkout until then.' : 'Clients see no card button until then.'
  const description =
    mode === 'test'
      ? `Test mode. Only you see Stripe on the invoice page, while signed in. Use card 4242 4242 4242 4242. ${fallback}`
      : enabled
        ? 'Live. Clients pay by card, Apple Pay or Google Pay through Stripe. Payments mark the invoice paid; fees and payouts reach Books from the Stripe feed.'
        : `Live keys are in. Only you see Stripe while signed in, so you can run a £1 test. Turn on to send clients to Stripe. ${fallback}`

  return (
    <SettingsRow
      title={mode === 'test' ? 'Stripe (test mode)' : 'Stripe for clients'}
      description={description}
      control={
        mode === 'test' ? (
          <span className="status-badge no-dot status-amber">Test</span>
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Send clients to Stripe for card payment"
            disabled={saving}
            onClick={() => void setEnabled(!enabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-pill border transition disabled:opacity-60 ${
              enabled ? 'border-[color:var(--accent)] bg-[var(--accent)]' : 'border-[color:var(--border-light)] bg-[var(--surface-3)]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-5 w-5 rounded-pill bg-white shadow-[var(--shadow-sm)] transition ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`}
            />
          </button>
        )
      }
    />
  )
}
