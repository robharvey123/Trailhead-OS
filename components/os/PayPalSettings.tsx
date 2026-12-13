'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { SettingsRow } from '@/components/os/settings/SettingsCard'

function NotSetUp() {
  return (
    <p className="rounded-control border border-[color:var(--border)] bg-[var(--surface-2)] p-3 text-sm text-[color:var(--text-2)]">
      Set <code>PAYPAL_CLIENT_ID</code> and <code>PAYPAL_CLIENT_SECRET</code> in Vercel, then redeploy. Steps are in <code>docs/paypal-setup.md</code>.
    </p>
  )
}

/** The PayPal account as a bank feed: sync and last run. Sits inside a settings card on Banking. */
export function PayPalConnection({
  configured,
  webhookConfigured,
  lastSyncedAt,
  lastSyncError,
}: {
  configured: boolean
  webhookConfigured: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function sync() {
    setBusy(true)
    try {
      const res = await fetch('/api/bank/paypal/sync', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok) toast.error(typeof data.error === 'string' ? data.error : 'Sync failed')
      else {
        const paired = Number(data.transfersPaired ?? 0)
        toast.success(`Synced ${Number(data.transactions ?? 0)} PayPal transactions.${paired > 0 ? ` ${paired} bank transfers paired.` : ''}`)
        router.refresh()
      }
    } finally {
      setBusy(false)
    }
  }

  if (!configured) return <NotSetUp />

  return (
    <div>
      {lastSyncError ? (
        <p className="mb-4 rounded-control border border-[color:var(--amber)] bg-[var(--amber-dim)] p-3 text-sm text-[var(--amber-strong)]">{lastSyncError}</p>
      ) : null}
      <SettingsRow
        title="Transactions"
        description={`${
          lastSyncedAt ? `Last synced ${new Date(lastSyncedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Not synced yet.'
        } Syncs hourly. PayPal's reporting runs up to three hours behind.`}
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
            ? 'Invoices paid through PayPal are marked paid as soon as PayPal confirms.'
            : 'Set PAYPAL_WEBHOOK_ID in Vercel. Without it, a payment is still recorded when the client returns to the invoice, or on the hourly sync.'
        }
        control={<span className={`status-badge no-dot ${webhookConfigured ? 'status-green' : 'status-grey'}`}>{webhookConfigured ? 'On' : 'Off'}</span>}
      />
    </div>
  )
}

/** Whether client invoices offer PayPal. Sits in "How clients pay" on Settings, Invoicing. */
export function PayPalCheckoutControl({ configured, sandbox, enabled }: { configured: boolean; sandbox: boolean; enabled: boolean }) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)

  async function setEnabled(next: boolean) {
    setSaving(true)
    try {
      const res = await fetch('/api/bank/paypal/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) toast.error(data.error ?? 'Could not save')
      else {
        toast.success(next ? 'PayPal is offered on invoices.' : 'PayPal is off on invoices.')
        router.refresh()
      }
    } finally {
      setSaving(false)
    }
  }

  if (!configured) {
    return (
      <SettingsRow
        title="PayPal"
        description={
          <>
            Set <code>PAYPAL_CLIENT_ID</code> and <code>PAYPAL_CLIENT_SECRET</code> in Vercel to offer Pay with PayPal or card on invoices.
          </>
        }
        control={<span className="status-badge no-dot status-grey">Not set up</span>}
      />
    )
  }

  const description = sandbox
    ? enabled
      ? 'Test mode. Only you see the PayPal button, and only while signed in. Clients see it once PAYPAL_ENV is set to live.'
      : 'Test mode. Turn on to try a sandbox payment on one of your own invoices.'
    : enabled
      ? 'Clients see Pay with PayPal or card under bank transfer. Payers can use a PayPal account or a card as a guest. PayPal fees go to bank charges.'
      : 'Off. Invoices offer bank transfer, plus card if that is on.'

  return (
    <SettingsRow
      title={sandbox ? 'PayPal (sandbox)' : 'PayPal'}
      description={description}
      control={
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Offer PayPal on invoices"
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
      }
    />
  )
}
