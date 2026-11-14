'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { apiFetch } from '@/lib/api-fetch'
import type { SyncStatusInput } from '@/lib/sync-status'
import SyncStatus from './SyncStatus'
import { useGoogleSyncStatus } from './useGoogleSyncStatus'

const NOT_CONNECTED: SyncStatusInput = { connected: false, lastSuccessAt: null }

/**
 * "Sync now" for the account/contact email sections, with mail's real sync
 * state beside it: the last successful sync, a warning when that is more than
 * a day old, and a plain "needs reconnecting" when Google has refused the
 * account. Runs the same /api/gmail/sync call InboxClient uses, then
 * router.refresh() so the server-fetched emailThreads re-query.
 *
 * The state comes from /api/sync/status because the two detail pages do not
 * pass it down. Only an admin can read it (row security), so everyone else
 * sees the button alone, as before.
 */
export default function SyncMailButton() {
  const router = useRouter()
  const { status, reload } = useGoogleSyncStatus()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reconnect, setReconnect] = useState(false)

  async function sync() {
    setBusy(true)
    setError(null)
    setReconnect(false)
    try {
      const result = await apiFetch<{ reconnectRequired?: boolean }>('/api/gmail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sinceDays: 7 }),
      })
      // The sync has just written its last success, or the reconnect flag.
      void reload()
      if (result?.reconnectRequired) {
        setReconnect(true)
        return
      }
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed')
    } finally {
      setBusy(false)
    }
  }

  // The sync's own answer wins: if it has just said the account was refused,
  // show that even to someone who cannot read the stored state.
  const mail: SyncStatusInput = reconnect
    ? { lastSuccessAt: status?.mail.lastSuccessAt ?? null, connected: true, needsReconnect: true }
    : (status?.mail ?? NOT_CONNECTED)

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {error ? <span className="text-xs text-[var(--red-strong)]">{error}</span> : null}
      <SyncStatus
        status={mail}
        service="Google"
        action={
          <button type="button" className="btn btn-ghost btn-sm" onClick={sync} disabled={busy}>
            {busy ? 'Syncing…' : '↻ Sync now'}
          </button>
        }
      />
    </span>
  )
}
