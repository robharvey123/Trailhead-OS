'use client'

import { useState, useTransition } from 'react'
import { syncMyCalendar } from './actions'

export default function SyncCalendarButton() {
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <span className="flex items-center gap-2">
      {msg ? <span className="text-xs text-[color:var(--text-3)]" role="status">{msg}</span> : null}
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await syncMyCalendar()
            setMsg(res.ok ? 'Up to date' : res.error)
          })
        }
      >
        {pending ? 'Syncing…' : 'Sync now'}
      </button>
    </span>
  )
}
