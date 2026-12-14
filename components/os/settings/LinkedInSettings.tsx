'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { MessagingAccount, MessagingIdentity } from '@/lib/messaging/types'
import { ago, call, UnmatchedRow } from './MessagingSettings'

type Note = { text: string; tone: 'ok' | 'error' }

const STATUS: Record<MessagingAccount['status'], { tone: string; text: string }> = {
  pending: { tone: 'grey', text: 'Waiting for the extension' },
  connected: { tone: 'green', text: 'Live' },
  reconnect: { tone: 'amber', text: 'Sign in to LinkedIn' },
  error: { tone: 'red', text: 'Stopped' },
  disconnected: { tone: 'grey', text: 'Disconnected' },
}

export const EXTENSION_DOWNLOAD = '/downloads/trailhead-linkedin-bridge.zip'

/**
 * Settings > Integrations > LinkedIn. The bridge is a private Chrome extension
 * in Rob's own Chrome; this card makes its token, shows whether it is alive,
 * and files unmatched LinkedIn people. Owner only.
 */
export default function LinkedInSettings({
  account,
  unmatched,
  suggestions,
}: {
  account: MessagingAccount | null
  unmatched: MessagingIdentity[]
  /** identity id -> a contact with the same name. */
  suggestions: Record<string, { id: string; name: string }>
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const live = account && account.status !== 'disconnected' ? account : null
  const state = (live?.sync_state ?? {}) as { last_sync_at?: string; resync_requested_at?: string | null; extension_version?: string | null }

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

  const makeToken = () =>
    run('token', async () => {
      const b = await call('/api/messaging/linkedin/token', { method: 'POST', body: '{}' })
      setToken(String(b.token))
      setCopied(false)
    })

  const resync = () =>
    run('resync', async () => {
      await call('/api/messaging/linkedin/resync', { method: 'POST', body: '{}' })
      return 'The extension will list your LinkedIn inbox again on its next check, within about 5 minutes, and file chats with your contacts.'
    })

  const disconnect = (id: string) =>
    run('disconnect', async () => {
      await call(`/api/messaging/accounts/${id}`, { method: 'DELETE' })
      setToken(null)
      return 'Disconnected. The extension is no longer accepted; remove it from Chrome too. Messages already filed stay on your contacts.'
    })

  async function copy() {
    if (!token) return
    await navigator.clipboard.writeText(token).catch(() => undefined)
    setCopied(true)
  }

  const s = live ? STATUS[live.status] : null

  return (
    <div className="space-y-5">
      {live && s ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color:var(--border)] px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-[color:var(--text)]">{live.label ?? 'LinkedIn'}</span>
              <span className={`status-badge no-dot status-${s.tone}`}>{s.text}</span>
            </div>
            <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
              {live.status_detail ??
                (live.status === 'pending'
                  ? 'Paste the token into the extension to start.'
                  : `Last check ${ago(state.last_sync_at ?? null)} · last message ${ago(live.last_event_at)}${state.resync_requested_at ? ' · full sync queued' : ''}`)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy || live.status !== 'connected'} onClick={() => void resync()}>
              {busy === 'resync' ? 'Queuing…' : 'Sync inbox again'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void makeToken()}>
              {busy === 'token' ? 'Making…' : 'New token'}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void disconnect(live.id)}>
              {busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
            </button>
          </div>
        </div>
      ) : null}

      {!live || live.status === 'pending' || token ? (
        <ol className="list-decimal space-y-2 pl-5 text-sm text-[color:var(--text-2)]">
          <li>
            <a className="font-medium text-[color:var(--text)] underline underline-offset-2" href={EXTENSION_DOWNLOAD} download>
              Download the Trailhead LinkedIn bridge
            </a>{' '}
            and unzip it somewhere it can stay, such as your Documents folder.
          </li>
          <li>
            In Chrome open <code>chrome://extensions</code>, switch on <strong>Developer mode</strong> (top right), press <strong>Load unpacked</strong> and pick the unzipped folder.
          </li>
          <li>
            {token ? (
              <span>Copy this token into the extension&apos;s settings page that just opened (or click the extension&apos;s icon). It is shown once.</span>
            ) : (
              <span>Make a bridge token and paste it into the extension&apos;s settings page.</span>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {token ? (
                <>
                  <code className="max-w-full truncate rounded-md border border-[color:var(--border)] bg-[color:var(--surface-2)] px-2 py-1 text-xs">{token}</code>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy()}>
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void makeToken()}>
                  {busy === 'token' ? 'Making…' : 'Make bridge token'}
                </button>
              )}
            </div>
          </li>
          <li>Stay signed in to LinkedIn in Chrome as usual. The extension checks your inbox every few minutes while Chrome is open and catches up when you come back.</li>
        </ol>
      ) : null}

      {note ? <p className={`text-xs ${note.tone === 'ok' ? 'text-[color:var(--text-2)]' : 'text-[color:var(--red,#b42318)]'}`}>{note.text}</p> : null}

      {unmatched.length ? (
        <div>
          <h3 className="text-sm font-semibold text-[color:var(--text)]">Unmatched LinkedIn people</h3>
          <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
            People you are messaging on LinkedIn who are not contacts yet. Nothing they said is stored. Add or link one and their chat files itself within a few minutes; future chats match by their LinkedIn URL.
          </p>
          <ul className="mt-3 divide-y divide-[color:var(--border)] rounded-lg border border-[color:var(--border)]">
            {unmatched.map((i) => (
              <UnmatchedRow
                key={i.id}
                identity={i}
                suggestion={suggestions[i.id] ?? null}
                disabled={!!busy}
                onDone={(text) => {
                  setNote({ tone: 'ok', text })
                  router.refresh()
                }}
                onError={(text) => setNote({ tone: 'error', text })}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
