'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { formatPhone } from '@/lib/messaging/phone'
import type { MessagingAccount, MessagingIdentity } from '@/lib/messaging/types'

type Note = { text: string; tone: 'ok' | 'error' }
type ContactHit = { id: string; name: string; company: string | null; phone: string | null }

const STATUS: Record<MessagingAccount['status'], { tone: string; text: string }> = {
  pending: { tone: 'grey', text: 'Waiting for QR scan' },
  connected: { tone: 'green', text: 'Live' },
  reconnect: { tone: 'amber', text: 'Reconnect needed' },
  error: { tone: 'red', text: 'Stopped' },
  disconnected: { tone: 'grey', text: 'Disconnected' },
}

function ago(iso: string | null): string {
  if (!iso) return 'never'
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 48) return `${hrs}h ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Something went wrong')
  return body
}

/** Settings > Integrations > WhatsApp: connect by QR, sync, and file unmatched chats. Owner only. */
export default function MessagingSettings({
  configured,
  accounts,
  unmatched,
  flash,
}: {
  configured: boolean
  accounts: MessagingAccount[]
  unmatched: MessagingIdentity[]
  flash: 'connected' | 'failed' | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(
    flash === 'connected'
      ? { tone: 'ok', text: 'WhatsApp connected. Pulling the last 30 days of chats with your contacts now.' }
      : flash === 'failed'
        ? { tone: 'error', text: 'The QR scan did not complete. Try again.' }
        : null
  )
  const live = accounts.filter((a) => a.status !== 'disconnected' && !(a.status === 'pending' && !a.external_account_id))

  async function run(key: string, fn: () => Promise<string | void>) {
    setBusy(key)
    setNote(null)
    try {
      const text = await fn()
      if (text) setNote({ tone: 'ok', text })
      router.refresh()
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Something went wrong' })
    } finally {
      setBusy(null)
    }
  }

  const connect = (reconnectId?: string) =>
    run(reconnectId ? `reconnect-${reconnectId}` : 'connect', async () => {
      const b = await call('/api/messaging/connect', { method: 'POST', body: JSON.stringify(reconnectId ? { reconnectId } : { channel: 'whatsapp' }) })
      window.location.href = String(b.url)
    })

  const sync = (id: string) =>
    run(`sync-${id}`, async () => {
      const b = await call(`/api/messaging/accounts/${id}/sync`, { method: 'POST' })
      const more = b.more ? ' More chats left, press Sync again.' : ''
      return `Checked ${b.chats} chats: ${b.matchedChats} with contacts, ${b.inserted} new messages filed.${more}`
    })

  const disconnect = (id: string) =>
    run(`disconnect-${id}`, async () => {
      await call(`/api/messaging/accounts/${id}`, { method: 'DELETE' })
      return 'Disconnected. Messages already filed stay on your contacts.'
    })

  return (
    <div className="space-y-5">
      {!configured ? (
        <p className="text-sm text-[color:var(--text-2)]">
          Add <code>UNIPILE_DSN</code>, <code>UNIPILE_API_KEY</code> and <code>UNIPILE_WEBHOOK_SECRET</code> in Vercel, then redeploy. Connect then shows a QR code to scan from WhatsApp &gt; Linked devices.
        </p>
      ) : (
        <div className="space-y-2">
          {live.map((a) => {
            const s = STATUS[a.status]
            return (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color:var(--border)] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[color:var(--text)]">{a.label ?? 'WhatsApp'}</span>
                    <span className={`status-badge no-dot status-${s.tone}`}>{s.text}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
                    {a.status_detail ?? `Last message ${ago(a.last_event_at)} · history pulled ${ago(a.last_backfill_at)}`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {a.status === 'reconnect' || a.status === 'error' ? (
                    <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void connect(a.id)}>
                      {busy === `reconnect-${a.id}` ? 'Opening…' : 'Reconnect'}
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy || a.status !== 'connected'} onClick={() => void sync(a.id)}>
                    {busy === `sync-${a.id}` ? 'Syncing…' : 'Sync last 30 days'}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void disconnect(a.id)}>
                    {busy === `disconnect-${a.id}` ? 'Disconnecting…' : 'Disconnect'}
                  </button>
                </div>
              </div>
            )
          })}
          {live.length === 0 ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void connect()}>
              {busy === 'connect' ? 'Opening QR code…' : 'Connect WhatsApp'}
            </button>
          ) : null}
        </div>
      )}

      {note ? <p className={`text-xs ${note.tone === 'ok' ? 'text-[color:var(--text-2)]' : 'text-[color:var(--red,#b42318)]'}`}>{note.text}</p> : null}

      {unmatched.length ? (
        <div>
          <h3 className="text-sm font-semibold text-[color:var(--text)]">Unmatched chats</h3>
          <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
            Numbers that messaged you but are not on a contact. Nothing they said is stored. Link one to a contact to file the last 30 days, or ignore it.
          </p>
          <ul className="mt-3 divide-y divide-[color:var(--border)] rounded-lg border border-[color:var(--border)]">
            {unmatched.map((i) => (
              <UnmatchedRow key={i.id} identity={i} disabled={!!busy} onDone={(text) => { setNote({ tone: 'ok', text }); router.refresh() }} onError={(text) => setNote({ tone: 'error', text })} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function UnmatchedRow({
  identity,
  disabled,
  onDone,
  onError,
}: {
  identity: MessagingIdentity
  disabled: boolean
  onDone: (text: string) => void
  onError: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ContactHit[]>([])
  const [working, setWorking] = useState(false)
  const who = identity.display_name || formatPhone(identity.phone) || identity.identifier

  useEffect(() => {
    if (!open || q.trim().length < 2) {
      setHits([])
      return
    }
    const t = setTimeout(() => {
      fetch(`/api/contacts?search=${encodeURIComponent(q.trim())}`)
        .then((r) => r.json())
        .then((b: { contacts?: ContactHit[] }) => setHits((b.contacts ?? []).slice(0, 6)))
        .catch(() => setHits([]))
    }, 250)
    return () => clearTimeout(t)
  }, [q, open])

  async function patch(body: Record<string, unknown>, done: string) {
    setWorking(true)
    try {
      const b = await call(`/api/messaging/identities/${identity.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      onDone(typeof b.pulled === 'number' && b.pulled > 0 ? `${done} ${b.pulled} messages filed.` : done)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setWorking(false)
    }
  }

  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm text-[color:var(--text)]">{who}</p>
          <p className="text-xs text-[color:var(--text-3)]">
            {[identity.display_name && identity.phone ? formatPhone(identity.phone) : null, `${identity.message_count} message${identity.message_count === 1 ? '' : 's'}`, `last ${ago(identity.last_seen_at)}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || working} onClick={() => setOpen((v) => !v)}>
            Link to contact
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={disabled || working} onClick={() => void patch({ ignored: true }, `Ignoring ${who}.`)}>
            Ignore
          </button>
        </div>
      </div>
      {open ? (
        <div className="mt-2 space-y-1.5">
          <input className="os-input w-full" autoFocus placeholder="Search contacts by name or company" value={q} onChange={(e) => setQ(e.target.value)} />
          {hits.map((c) => (
            <button
              key={c.id}
              type="button"
              disabled={working}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-[color:var(--surface-2)]"
              onClick={() => void patch({ contact_id: c.id }, `Linked ${who} to ${c.name}.`)}
            >
              <span>{c.name}</span>
              <span className="text-xs text-[color:var(--text-3)]">{c.company ?? ''}</span>
            </button>
          ))}
          {q.trim().length >= 2 && hits.length === 0 ? <p className="px-2 text-xs text-[color:var(--text-3)]">No contacts match.</p> : null}
        </div>
      ) : null}
    </li>
  )
}
