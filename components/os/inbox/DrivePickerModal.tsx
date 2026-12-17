'use client'

import { useCallback, useEffect, useState } from 'react'
import Modal from '@/components/ui/Modal'
import { formatBytes, formatDate } from '@/lib/documents/format'
import { EMAIL_ATTACHMENT_LIMIT_BYTES, formatMb } from '@/lib/email/attachment-limits'

type DriveFile = {
  id: string
  name: string
  mimeType: string
  isFolder: boolean
  size: number | null
  modifiedTime: string | null
  webViewLink: string | null
  modifiedBy: string | null
}
type Scope = { target: 'account' | 'contact' | 'engagement' | 'project'; id: string; label: string; kind: string }

export type DriveAttachment = { filename: string; contentType: string; dataBase64: string; size: number }
export type DriveLink = { fileId: string; name: string; url: string }

type ListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; files: DriveFile[] }

const KIND: Array<[RegExp, string]> = [
  [/folder$/, 'Folder'],
  [/google-apps\.document$/, 'Google Doc'],
  [/google-apps\.spreadsheet$/, 'Google Sheet'],
  [/google-apps\.presentation$/, 'Google Slides'],
  [/pdf$/, 'PDF'],
  [/^image\//, 'Image'],
  [/wordprocessingml|msword/, 'Word'],
  [/spreadsheetml|ms-excel|csv/, 'Spreadsheet'],
  [/presentationml|ms-powerpoint/, 'Deck'],
]
const kindLabel = (mime: string) => KIND.find(([re]) => re.test(mime))?.[1] ?? 'File'
const isNative = (mime: string) => mime.startsWith('application/vnd.google-apps.')

async function getJson<T>(url: string, init?: RequestInit): Promise<T & { error?: string }> {
  const res = await fetch(url, { cache: 'no-store', ...init })
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; tooLarge?: boolean }
  if (!res.ok) {
    const err = new Error(body.error || 'Something went wrong') as Error & { tooLarge?: boolean }
    err.tooLarge = !!body.tooLarge
    throw err
  }
  return body
}

/**
 * Pick files from the Trailhead Shared Drive for an email. The recipients'
 * folders (person, account, their engagements and projects) come first;
 * search covers the whole Drive. Each file goes in as a real attachment (a
 * copy, Docs/Slides as PDF, Sheets as Excel) or as a view link.
 */
export default function DrivePickerModal({
  emails,
  accountId,
  usedBytes,
  onAttach,
  onLink,
  onClose,
}: {
  emails: string[]
  accountId: string | null
  /** Bytes already attached to the email, so the size limit counts the total. */
  usedBytes: number
  onAttach: (file: DriveAttachment, fileId: string) => void
  onLink: (link: DriveLink) => void
  onClose: () => void
}) {
  const [scopes, setScopes] = useState<Scope[] | null>(null)
  const [configured, setConfigured] = useState(true)
  const [scopeIndex, setScopeIndex] = useState(0)
  const [trail, setTrail] = useState<Array<{ id: string; name: string }>>([])
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [query, setQuery] = useState('')
  const [searched, setSearched] = useState('')
  const [busy, setBusy] = useState<Record<string, 'attach' | 'link' | undefined>>({})
  const [added, setAdded] = useState<Record<string, 'attached' | 'linked' | undefined>>({})
  const [notice, setNotice] = useState<{ fileId: string; text: string; offerLink: boolean } | null>(null)
  const [error, setError] = useState('')

  const emailKey = emails.join(',')
  useEffect(() => {
    let live = true
    const params = new URLSearchParams({ emails: emailKey })
    if (accountId) params.set('account', accountId)
    getJson<{ configured: boolean; scopes: Scope[] }>(`/api/drive/compose?${params}`)
      .then((body) => {
        if (!live) return
        setConfigured(body.configured !== false)
        setScopes(body.scopes ?? [])
      })
      .catch((err: Error) => {
        if (!live) return
        setScopes([])
        setError(err.message)
      })
    return () => { live = false }
  }, [emailKey, accountId])

  const scope = scopes && scopes.length ? scopes[Math.min(scopeIndex, scopes.length - 1)] : null
  const current = trail.length ? trail[trail.length - 1].id : null

  const loadFolder = useCallback(async () => {
    if (!scope) return
    setList({ status: 'loading' })
    try {
      const params = new URLSearchParams({ target: scope.target, id: scope.id })
      if (current) params.set('folder', current)
      const body = await getJson<{ files: DriveFile[] }>(`/api/drive/folder?${params}`)
      setList({ status: 'ready', files: body.files ?? [] })
    } catch (err) {
      setList({ status: 'error', message: err instanceof Error ? err.message : 'Could not load the folder' })
    }
  }, [scope, current])

  useEffect(() => {
    if (searched) return
    if (scopes && scopes.length === 0) { setList({ status: 'ready', files: [] }); return }
    void loadFolder()
  }, [loadFolder, scopes, searched])

  async function runSearch(text: string) {
    const q = text.trim()
    if (q.length < 2) { setSearched(''); return }
    setSearched(q)
    setList({ status: 'loading' })
    try {
      const body = await getJson<{ files: DriveFile[] }>(`/api/drive/search?q=${encodeURIComponent(q)}`)
      setList({ status: 'ready', files: body.files ?? [] })
    } catch (err) {
      setList({ status: 'error', message: err instanceof Error ? err.message : 'Could not search Drive' })
    }
  }

  function clearSearch() {
    setQuery('')
    setSearched('')
  }

  function switchScope(i: number) {
    clearSearch()
    setTrail([])
    setScopeIndex(i)
  }

  async function attach(f: DriveFile) {
    setNotice(null); setError('')
    const room = EMAIL_ATTACHMENT_LIMIT_BYTES - usedBytes
    if (!isNative(f.mimeType) && f.size && f.size > room) {
      setNotice({
        fileId: f.id,
        offerLink: true,
        text: `${f.name} is ${formatMb(f.size)}. An email can carry ${formatMb(EMAIL_ATTACHMENT_LIMIT_BYTES)} of attachments${usedBytes ? ` and ${formatMb(Math.max(room, 0))} is left` : ''}, so send it as a link.`,
      })
      return
    }
    setBusy((b) => ({ ...b, [f.id]: 'attach' }))
    try {
      const body = await getJson<DriveAttachment>('/api/drive/email-file', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId: f.id, mode: 'attach' }),
      })
      if (body.size > room) {
        setNotice({ fileId: f.id, offerLink: true, text: `${body.filename} comes to ${formatMb(body.size)}, more than the ${formatMb(Math.max(room, 0))} left in this email. Send it as a link instead.` })
        return
      }
      onAttach(body, f.id)
      setAdded((a) => ({ ...a, [f.id]: 'attached' }))
    } catch (err) {
      const tooLarge = (err as { tooLarge?: boolean }).tooLarge
      setNotice({ fileId: f.id, offerLink: !!tooLarge, text: err instanceof Error ? err.message : 'Could not attach the file' })
    } finally {
      setBusy((b) => ({ ...b, [f.id]: undefined }))
    }
  }

  async function link(f: DriveFile) {
    setNotice(null); setError('')
    setBusy((b) => ({ ...b, [f.id]: 'link' }))
    try {
      const body = await getJson<{ url: string; name: string }>('/api/drive/email-file', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId: f.id, mode: 'link' }),
      })
      onLink({ fileId: f.id, name: body.name, url: body.url })
      setAdded((a) => ({ ...a, [f.id]: 'linked' }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not share the file')
    } finally {
      setBusy((b) => ({ ...b, [f.id]: undefined }))
    }
  }

  const files = list.status === 'ready' ? list.files : []

  return (
    <Modal
      open
      onClose={onClose}
      title="Add from Google Drive"
      closeLabel="Close Drive picker"
      overlayClassName="z-[60] p-4"
      panelClassName="flex max-h-[85vh] w-full max-w-xl flex-col rounded-card border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-lg)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
        <h2 className="text-base font-semibold text-[var(--text)]">Add from Google Drive</h2>
        <button onClick={onClose} aria-label="Close Drive picker" className="text-[var(--text-3)] hover:text-[var(--text)]">✕</button>
      </div>

      {!configured ? (
        <p className="p-5 text-sm text-[var(--text-3)]">Google Drive isn’t set up yet. Connect it in Settings, Integrations.</p>
      ) : (
        <>
          <div className="space-y-3 border-b border-[var(--border)] px-5 py-3">
            <form
              className="flex gap-2"
              onSubmit={(e) => { e.preventDefault(); void runSearch(query) }}
            >
              <input
                type="search"
                aria-label="Search all of Drive"
                className="min-w-0 flex-1 rounded-control border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                placeholder="Search all of Drive by file name…"
                value={query}
                onChange={(e) => { setQuery(e.target.value); if (!e.target.value) clearSearch() }}
              />
              <button type="submit" className="btn btn-ghost btn-sm" disabled={query.trim().length < 2}>Search</button>
            </form>

            {searched ? (
              <div className="flex items-center gap-2 text-xs text-[var(--text-3)]">
                Results for “{searched}” across the Trailhead Drive
                <button type="button" className="font-medium text-[var(--accent-strong)]" onClick={clearSearch}>Back to folders</button>
              </div>
            ) : scopes === null ? (
              <div className="flex gap-2" aria-hidden>
                <div className="h-6 w-28 animate-pulse rounded-control bg-[var(--surface-2)]" />
                <div className="h-6 w-36 animate-pulse rounded-control bg-[var(--surface-2)]" />
              </div>
            ) : scopes.length ? (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Folders for these recipients">
                {scopes.map((sc, i) => {
                  const active = i === scopeIndex
                  return (
                    <button
                      key={`${sc.target}:${sc.id}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => switchScope(i)}
                      className={`max-w-full truncate rounded-control border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft,var(--surface-2))] text-[var(--accent-strong)]'
                          : 'border-[var(--border)] text-[var(--text-2)] hover:bg-[var(--surface-2)]'
                      }`}
                      title={`${sc.kind}: ${sc.label}`}
                    >
                      <span className="text-[var(--text-3)]">{sc.kind} · </span>{sc.label}
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-3)]">
                {emails.length ? 'No Drive folders for these recipients yet.' : 'Add a recipient to see their folders.'} Search the whole Drive above.
              </p>
            )}

            {!searched && trail.length ? (
              <nav aria-label="Folder" className="flex flex-wrap items-center gap-1 text-xs">
                <button type="button" className="font-medium text-[var(--accent-strong)]" onClick={() => setTrail([])}>{scope?.label ?? 'Folder'}</button>
                {trail.map((f, i) => (
                  <span key={f.id} className="flex items-center gap-1">
                    <span className="text-[var(--text-3)]">/</span>
                    {i === trail.length - 1 ? (
                      <span className="font-medium text-[var(--text)]">{f.name}</span>
                    ) : (
                      <button type="button" className="font-medium text-[var(--accent-strong)]" onClick={() => setTrail((t) => t.slice(0, i + 1))}>{f.name}</button>
                    )}
                  </span>
                ))}
              </nav>
            ) : null}
          </div>

          {error ? <p role="alert" className="mx-5 mt-3 rounded-control bg-[var(--red-soft,#fdecec)] px-3 py-2 text-xs text-[var(--red-strong,#b42318)]">{error}</p> : null}

          <div className="min-h-[200px] flex-1 overflow-y-auto">
            {list.status === 'loading' ? (
              <div className="space-y-3 px-5 py-4" aria-hidden>
                <div className="h-4 w-2/3 animate-pulse rounded-control bg-[var(--surface-2)]" />
                <div className="h-4 w-1/2 animate-pulse rounded-control bg-[var(--surface-2)]" />
                <div className="h-4 w-3/5 animate-pulse rounded-control bg-[var(--surface-2)]" />
              </div>
            ) : list.status === 'error' ? (
              <p className="px-5 py-6 text-sm text-[var(--text-3)]">{list.message}</p>
            ) : files.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-[var(--text-3)]">
                {searched ? 'No files match.' : scope ? 'Nothing in this folder yet.' : ''}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {files.map((f) => {
                  const state = added[f.id]
                  const working = busy[f.id]
                  return (
                    <li key={f.id} className="px-5 py-2.5">
                      <div className="flex items-center gap-3">
                        {f.isFolder ? (
                          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setTrail((t) => [...t, { id: f.id, name: f.name }])} title="Open folder">
                            <span className="block truncate text-sm font-semibold text-[var(--text)]">📁 {f.name}</span>
                            <span className="block text-xs text-[var(--text-3)]">Folder</span>
                          </button>
                        ) : (
                          <div className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-[var(--text)]" title={f.name}>{f.name}</span>
                            <span className="block text-xs text-[var(--text-3)]">
                              {kindLabel(f.mimeType)}
                              {f.modifiedTime ? ` · ${formatDate(f.modifiedTime)}` : ''}
                              {f.size ? ` · ${formatBytes(f.size)}` : ''}
                              {isNative(f.mimeType) ? (f.mimeType.endsWith('spreadsheet') ? ' · attaches as Excel' : ' · attaches as PDF') : ''}
                            </span>
                          </div>
                        )}
                        {!f.isFolder ? (
                          <span className="flex shrink-0 items-center gap-1">
                            {state ? (
                              <span className="tag-chip accent">{state === 'attached' ? '✓ Attached' : '✓ Link added'}</span>
                            ) : (
                              <>
                                <button type="button" className="btn btn-ghost btn-sm" disabled={!!working} onClick={() => void link(f)} title="Share a view link in the email">
                                  {working === 'link' ? 'Sharing…' : '🔗 Link'}
                                </button>
                                <button type="button" className="btn btn-primary btn-sm" disabled={!!working} onClick={() => void attach(f)} title="Attach a copy to the email">
                                  {working === 'attach' ? 'Adding…' : '📎 Attach'}
                                </button>
                              </>
                            )}
                          </span>
                        ) : null}
                      </div>
                      {notice?.fileId === f.id ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-control bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--text-2)]">
                          <span className="min-w-0 flex-1">{notice.text}</span>
                          {notice.offerLink ? (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => void link(f)}>Send as link</button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3">
            <p className="text-[11px] leading-snug text-[var(--text-3)]">
              Attach adds a copy, up to {formatMb(EMAIL_ATTACHMENT_LIMIT_BYTES)} per email. Link lets anyone with the link view the file.
            </p>
            <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={onClose}>Done</button>
          </div>
        </>
      )}
    </Modal>
  )
}
