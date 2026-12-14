'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { apiFetch } from '@/lib/api-fetch'

/**
 * "↻ Sync now" for the account/contact email sections. Runs the same
 * /api/gmail/sync call InboxClient uses, then router.refresh() so the
 * server-fetched emailThreads re-query. Surfaces the reconnect case explicitly.
 * With `whatsApp` set (owner, live bridge connected) it also catches up that
 * contact's or account's WhatsApp chats.
 */
export default function SyncMailButton({ whatsApp = null }: { whatsApp?: { contactId: string } | { accountId: string } | null } = {}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reconnect, setReconnect] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function sync() {
    setBusy(true)
    setError(null)
    setReconnect(false)
    setNote(null)
    try {
      const [mail, wa] = await Promise.allSettled([
        apiFetch<{ reconnectRequired?: boolean }>('/api/gmail/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sinceDays: 7 }),
        }),
        whatsApp
          ? apiFetch<{ connected: boolean; linked: number; chats: number; inserted: number; linkedin?: { connected: boolean; requested: number } | null }>('/api/messaging/sync-record', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(whatsApp),
            })
          : Promise.resolve(null),
      ])
      if (wa.status === 'fulfilled' && wa.value) {
        const w = wa.value
        const parts: string[] = []
        if (w.connected) parts.push(w.chats === 0 ? 'No WhatsApp chat found' : `WhatsApp: ${w.inserted} new message${w.inserted === 1 ? '' : 's'}`)
        if (w.linkedin?.connected && w.linkedin.requested > 0) parts.push('LinkedIn chat syncing, back in a few minutes')
        setNote(parts.join(' · ') || null)
      } else if (wa.status === 'rejected') {
        setError(wa.reason instanceof Error ? `WhatsApp: ${wa.reason.message}` : 'WhatsApp sync failed')
      }
      if (mail.status === 'rejected') {
        setError(mail.reason instanceof Error ? mail.reason.message : 'Sync failed')
      } else if (mail.value?.reconnectRequired) {
        setReconnect(true)
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      {reconnect ? (
        <Link href="/calendar/integrations" className="td-sub text-[var(--amber-strong)]!">
          Reconnect your Google account
        </Link>
      ) : error ? (
        <span className="td-sub text-[var(--red-strong)]!">{error}</span>
      ) : note ? (
        <span className="td-sub">{note}</span>
      ) : null}
      <button type="button" className="btn btn-ghost btn-sm" onClick={sync} disabled={busy}>
        {busy ? 'Syncing…' : '↻ Sync now'}
      </button>
    </span>
  )
}
