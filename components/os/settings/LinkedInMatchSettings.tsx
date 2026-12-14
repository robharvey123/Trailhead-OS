'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { LinkedInMatchSummary } from '@/lib/crm/linkedin-connections'
import { ago, call } from './MessagingSettings'

type Note = { text: string; tone: 'ok' | 'error' }

const CONFIDENCE: Record<string, { tone: string; text: string }> = {
  medium: { tone: 'amber', text: 'Likely' },
  low: { tone: 'grey', text: 'Possible' },
}

/**
 * Settings > Integrations > LinkedIn > Match contacts. The extension reads
 * Rob's 1st-degree connections; sure matches (same email, or same name and
 * company) fill contacts' LinkedIn URLs on their own, the rest are listed
 * here for a yes or no. Connections.csv upload is the fallback. Owner only.
 */
export default function LinkedInMatchSettings({
  summary,
  live,
  state,
}: {
  summary: LinkedInMatchSummary
  live: boolean
  state: { connections_synced_at?: string | null; connections_seen_at?: string | null; connections_requested_at?: string | null }
}) {
  const router = useRouter()
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(new Set())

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

  const matchedText = (m: unknown) => {
    const r = (m ?? {}) as { linked?: number; suggested?: number }
    return `${r.linked ?? 0} contact${r.linked === 1 ? '' : 's'} linked, ${r.suggested ?? 0} to check below.`
  }

  const reread = () =>
    run('reread', async () => {
      await call('/api/messaging/linkedin/connections/reread', { method: 'POST', body: '{}' })
      return 'The extension will read your connections again from the top over its next few checks, then match contacts.'
    })

  const rematch = () =>
    run('match', async () => {
      const b = await call('/api/messaging/linkedin/connections', { method: 'POST', body: '' })
      return `Matched again: ${matchedText(b.matched)}`
    })

  const upload = (f: File) =>
    run('upload', async () => {
      const text = await f.text()
      const b = await call('/api/messaging/linkedin/connections', { method: 'POST', body: text, headers: { 'content-type': 'text/csv' } })
      const imp = (b.imported ?? {}) as { read?: number }
      return `Read ${imp.read ?? 0} connections. ${matchedText(b.matched)}`
    })

  const decide = (id: string, accept: boolean) =>
    run(id, async () => {
      await call(`/api/messaging/linkedin/suggestions/${id}`, { method: 'POST', body: JSON.stringify({ accept }) })
      setHidden((h) => new Set(h).add(id))
    })

  const status = !summary.connections
    ? live
      ? state.connections_seen_at
        ? 'Reading your connections now, a few pages each check.'
        : 'The extension starts reading your connections on its next check.'
      : 'Connect the extension above, or upload Connections.csv.'
    : state.connections_synced_at
      ? `${summary.connections.toLocaleString('en-GB')} connections, list complete ${ago(state.connections_synced_at)}. New ones are picked up daily.`
      : `${summary.connections.toLocaleString('en-GB')} connections read so far${state.connections_seen_at ? `, still reading (last ${ago(state.connections_seen_at)})` : ''}. Matching runs when the list is complete.`

  const pending = summary.pending.filter((p) => !hidden.has(p.id))

  return (
    <div className="mt-6 border-t border-[color:var(--border)] pt-5">
      <h3 className="text-sm font-semibold text-[color:var(--text)]">Match contacts to LinkedIn</h3>
      <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
        Only people you are connected to. A contact gets their LinkedIn URL on its own when the email or the name and company match; anything less sure waits here for you. No LinkedIn searches are made.
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color:var(--border)] px-3 py-2.5">
        <div className="min-w-0 text-xs text-[color:var(--text-2)]">
          <div>{status}</div>
          <div className="mt-0.5 text-[color:var(--text-3)]">
            {summary.autoLinked} linked automatically · {summary.pendingTotal} to check
            {state.connections_requested_at ? ' · full re-read queued' : ''}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy || !live} onClick={() => void reread()}>
            {busy === 'reread' ? 'Queuing…' : 'Read connections again'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy || !summary.connections} onClick={() => void rematch()}>
            {busy === 'match' ? 'Matching…' : 'Match now'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => file.current?.click()}>
            {busy === 'upload' ? 'Reading…' : 'Upload Connections.csv'}
          </button>
          <input
            ref={file}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void upload(f)
            }}
          />
        </div>
      </div>
      <p className="mt-1.5 text-[11px] text-[color:var(--text-3)]">
        Connections.csv comes from LinkedIn: Settings, Data privacy, Get a copy of your data, Connections. It also carries emails where people share them, which gives surer matches.
      </p>

      {note ? <p className={`mt-2 text-xs ${note.tone === 'ok' ? 'text-[color:var(--text-2)]' : 'text-[color:var(--red,#b42318)]'}`}>{note.text}</p> : null}

      {pending.length ? (
        <ul className="mt-3 divide-y divide-[color:var(--border)] rounded-lg border border-[color:var(--border)]">
          {pending.map((p) => {
            const c = CONFIDENCE[p.confidence] ?? CONFIDENCE.low
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Link href={`/crm/contacts/${p.contact_id}`} className="font-medium text-[color:var(--text)] hover:underline">
                      {p.contact_name ?? 'Contact'}
                    </Link>
                    {p.contact_company ? <span className="text-xs text-[color:var(--text-3)]">{p.contact_company}</span> : null}
                    <span className={`status-badge no-dot status-${c.tone}`}>{c.text}</span>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-[color:var(--text-2)]">
                    <a href={p.profile_url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                      {p.name ?? p.profile_url}
                    </a>
                    {p.headline ? ` · ${p.headline}` : ''}
                  </div>
                  {p.reason ? <div className="text-[11px] text-[color:var(--text-3)]">{p.reason}</div> : null}
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void decide(p.id, true)}>
                    {busy === p.id ? 'Saving…' : 'Link'}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void decide(p.id, false)}>
                    Not them
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
      {summary.pendingTotal > summary.pending.length ? (
        <p className="mt-2 text-[11px] text-[color:var(--text-3)]">Showing {summary.pending.length} of {summary.pendingTotal}. More appear as you go.</p>
      ) : null}
    </div>
  )
}
