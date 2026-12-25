'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { syncMeetingsNow } from '@/app/(os)/crm/actions'

/** Pulls Google Meet calls. Trailhead Notes meetings are pushed by the Mac app, so they need no button. */
export default function SyncMeetingsButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function onClick() {
    setBusy(true)
    setError(null)
    setMessage(null)
    const res = await syncMeetingsNow()
    setBusy(false)
    if (res.error) {
      setError(res.error)
      return
    }
    setMessage(`${res.meet ?? 0} new from Meet`)
    router.refresh()
  }

  return (
    <div className="flex items-center gap-3">
      {message ? <span className="text-xs text-[var(--text-2)]">{message}</span> : null}
      {error ? <span className="text-xs text-[var(--red-strong)]">{error}</span> : null}
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        className="btn btn-ghost"
      >
        {busy ? 'Checking…' : 'Check Google Meet'}
      </button>
    </div>
  )
}
