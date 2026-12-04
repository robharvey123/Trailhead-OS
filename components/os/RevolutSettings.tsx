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
}: {
  configured: boolean
  sandbox: boolean
  webhookRegistered: boolean
  lastSyncedAt: string | null
  lastSyncError: string | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<'sync' | 'webhook' | null>(null)

  async function post(kind: 'sync' | 'webhook', done: (data: Record<string, unknown>) => string) {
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
    </section>
  )
}
