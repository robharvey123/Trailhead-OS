'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { syncGranolaNow } from '@/app/(os)/crm/actions'
import type { SyncStatusInput } from '@/lib/sync-status'
import SyncStatus from './SyncStatus'

/**
 * "Sync now" on the Meetings page, with the Granola sync's real state beside
 * it. `status` is read from the database by the page; the action revalidates
 * the page, so the line updates after a manual sync.
 */
export default function SyncGranolaButton({ status }: { status: SyncStatusInput }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function onClick() {
    setBusy(true)
    setError(null)
    setMessage(null)
    const res = await syncGranolaNow()
    setBusy(false)
    if (res.error) {
      setError(res.error)
      return
    }
    const parts = [`${res.synced ?? 0} synced`, `${res.linked ?? 0} linked`]
    if (res.rateLimited) parts.push('rate limited, try again shortly')
    setMessage(parts.join(' · '))
    router.refresh()
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {message ? <span className="text-xs text-[var(--text-2)]">{message}</span> : null}
      {error ? <span className="text-xs text-[var(--red-strong)]">{error}</span> : null}
      <SyncStatus
        status={status}
        service="Granola"
        notConnected="Granola is not configured"
        reconnectHref={null}
        action={
          <button type="button" onClick={onClick} disabled={busy} className="btn btn-ghost">
            {busy ? 'Syncing…' : 'Sync now'}
          </button>
        }
      />
    </div>
  )
}
