'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Modal from '@/components/ui/Modal'
import EntityCombobox, { type EntityKind } from '@/components/os/EntityCombobox'
import { formatBytes } from '@/lib/documents/format'
import type { EmailAttachmentMeta } from '@/lib/types'

type Target = 'account' | 'contact' | 'engagement' | 'project'
type Scope = { target: Target; id: string; label: string; kind: string; hasFolder?: boolean }
type Folder = { id: string; name: string; isFolder: boolean }

type SaveResponse = { file: { webViewLink: string | null }; folderId: string; folderUrl: string }

export type SavedToDrive = { folderUrl: string; fileUrl: string | null; path: string }

const KIND_LABEL: Record<Target, string> = { contact: 'Person', account: 'Account', engagement: 'Engagement', project: 'Project' }

type ListState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; folders: Folder[]; files: number; noFolderYet: boolean }

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init })
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(body.error || 'Something went wrong')
  return body
}

/**
 * Pick a Google Drive folder and copy email attachments into it. The sender's
 * person and account folders and their open work come first; any other record
 * can be picked; within a record's folder you can open subfolders or name a
 * new one. Records without a folder get one on save.
 */
export default function SaveToDriveModal({
  messageId,
  attachments,
  emails,
  accountId,
  onSaved,
  onClose,
}: {
  messageId: string
  attachments: EmailAttachmentMeta[]
  emails: string[]
  accountId: string | null
  onSaved: (attachmentId: string, result: SavedToDrive) => void
  onClose: () => void
}) {
  const [configured, setConfigured] = useState(true)
  const [scopes, setScopes] = useState<Scope[] | null>(null)
  const [picked, setPicked] = useState<Scope | null>(null)
  const [otherKind, setOtherKind] = useState<EntityKind>('account')
  const [showOther, setShowOther] = useState(false)
  const [trail, setTrail] = useState<Array<{ id: string; name: string }>>([])
  const [list, setList] = useState<ListState>({ status: 'idle' })
  const [newFolder, setNewFolder] = useState('')
  const [addingFolder, setAddingFolder] = useState(false)
  const [progress, setProgress] = useState<Record<string, 'saving' | 'done' | string>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ folderUrl: string; path: string } | null>(null)

  const emailKey = emails.join(',')
  useEffect(() => {
    let live = true
    const params = new URLSearchParams({ emails: emailKey, save: '1' })
    if (accountId) params.set('account', accountId)
    getJson<{ configured: boolean; scopes: Scope[] }>(`/api/drive/compose?${params}`)
      .then((body) => {
        if (!live) return
        setConfigured(body.configured !== false)
        const s = body.scopes ?? []
        setScopes(s)
        if (s.length) setPicked(s[0])
        else setShowOther(true)
      })
      .catch(() => {
        if (!live) return
        setScopes([])
        setShowOther(true)
      })
    return () => { live = false }
  }, [emailKey, accountId])

  const current = trail.length ? trail[trail.length - 1].id : null

  const loadFolder = useCallback(async () => {
    if (!picked) { setList({ status: 'idle' }); return }
    setList({ status: 'loading' })
    try {
      const params = new URLSearchParams({ target: picked.target, id: picked.id })
      if (current) params.set('folder', current)
      const body = await getJson<{ configured?: boolean; folderId: string | null; files: Folder[] }>(`/api/drive/folder?${params}`)
      if (body.configured === false) { setConfigured(false); return }
      const all = body.files ?? []
      setList({ status: 'ready', folders: all.filter((f) => f.isFolder), files: all.filter((f) => !f.isFolder).length, noFolderYet: !body.folderId })
    } catch (err) {
      setList({ status: 'error', message: err instanceof Error ? err.message : 'Could not load the folder' })
    }
  }, [picked, current])

  useEffect(() => { void loadFolder() }, [loadFolder])

  function pick(s: Scope) {
    setPicked(s)
    setTrail([])
    setNewFolder('')
    setAddingFolder(false)
    setResult(null)
  }

  const path = useMemo(() => {
    if (!picked) return ''
    return [picked.label, ...trail.map((t) => t.name), newFolder.trim()].filter(Boolean).join(' / ')
  }, [picked, trail, newFolder])

  async function save() {
    if (!picked || busy) return
    setBusy(true)
    setResult(null)
    let folderUrl = ''
    let folderAfterNew: string | null = null
    for (const a of attachments) {
      if (progress[a.attachment_id] === 'done') continue
      setProgress((p) => ({ ...p, [a.attachment_id]: 'saving' }))
      try {
        const body: SaveResponse = await getJson<SaveResponse>(
          `/api/gmail/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(a.attachment_id)}/drive`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              target: picked.target,
              id: picked.id,
              // After the first file made the new folder, the rest go straight into it.
              folder: folderAfterNew ?? current,
              new_folder: folderAfterNew ? undefined : newFolder.trim() || undefined,
            }),
          }
        )
        if (newFolder.trim()) folderAfterNew = body.folderId
        folderUrl = body.folderUrl
        setProgress((p) => ({ ...p, [a.attachment_id]: 'done' }))
        onSaved(a.attachment_id, { folderUrl: body.folderUrl, fileUrl: body.file.webViewLink, path })
      } catch (err) {
        setProgress((p) => ({ ...p, [a.attachment_id]: err instanceof Error ? err.message : 'Failed' }))
      }
    }
    setBusy(false)
    if (folderUrl) setResult({ folderUrl, path })
  }

  const allDone = attachments.every((a) => progress[a.attachment_id] === 'done')
  const failed = attachments.some((a) => { const s = progress[a.attachment_id]; return s && s !== 'saving' && s !== 'done' })
  const title = attachments.length === 1 ? `Save “${attachments[0].filename}” to Drive` : `Save ${attachments.length} attachments to Drive`
  const allScopes = scopes ?? []
  const pickedIsListed = picked && allScopes.some((s) => s.target === picked.target && s.id === picked.id)

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      closeLabel="Close"
      overlayClassName="z-[60] p-4"
      panelClassName="flex max-h-[85vh] w-full max-w-xl flex-col rounded-card border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-lg)]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3">
        <h2 className="min-w-0 truncate text-base font-semibold text-[var(--text)]">{title}</h2>
        <button onClick={onClose} aria-label="Close" className="text-[var(--text-3)] hover:text-[var(--text)]">✕</button>
      </div>

      {!configured ? (
        <p className="p-5 text-sm text-[var(--text-3)]">Google Drive isn’t set up yet. Connect it in Settings, Integrations.</p>
      ) : (
        <>
          <div className="space-y-3 border-b border-[var(--border)] px-5 py-3">
            {scopes === null ? (
              <div className="flex gap-2" aria-hidden>
                <div className="h-6 w-28 animate-pulse rounded-control bg-[var(--surface-2)]" />
                <div className="h-6 w-36 animate-pulse rounded-control bg-[var(--surface-2)]" />
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Folders">
                {allScopes.map((sc) => {
                  const active = picked?.target === sc.target && picked?.id === sc.id
                  return (
                    <button
                      key={`${sc.target}:${sc.id}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => pick(sc)}
                      className={`max-w-full truncate rounded-control border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-dim)] text-[var(--accent-strong)]'
                          : 'border-[var(--border)] text-[var(--text-2)] hover:bg-[var(--surface-2)]'
                      }`}
                      title={`${sc.kind}: ${sc.label}`}
                    >
                      <span className="text-[var(--text-3)]">{sc.kind} · </span>{sc.label}
                    </button>
                  )
                })}
                {picked && !pickedIsListed ? (
                  <span className="max-w-full truncate rounded-control border border-[var(--accent)] bg-[var(--accent-dim)] px-2.5 py-1 text-xs font-medium text-[var(--accent-strong)]">
                    <span className="text-[var(--text-3)]">{picked.kind} · </span>{picked.label}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => setShowOther((v) => !v)}
                  className="rounded-control border border-dashed border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)]"
                  aria-expanded={showOther}
                >
                  Other record…
                </button>
              </div>
            )}

            {showOther ? (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Record type"
                  className="os-input px-2 py-2 text-sm"
                  value={otherKind}
                  onChange={(e) => setOtherKind(e.target.value as EntityKind)}
                >
                  <option value="account">Account</option>
                  <option value="contact">Person</option>
                  <option value="engagement">Engagement</option>
                  <option value="project">Project</option>
                </select>
                <div className="min-w-[200px] flex-1">
                  <EntityCombobox
                    key={otherKind}
                    label=""
                    entity={otherKind}
                    value=""
                    allowCreate={false}
                    placeholder={`Find a${otherKind === 'account' || otherKind === 'engagement' ? 'n' : ''} ${KIND_LABEL[otherKind].toLowerCase()}…`}
                    onChange={(opt) => {
                      if (!opt.id) return
                      pick({ target: otherKind, id: opt.id, label: opt.label, kind: KIND_LABEL[otherKind] })
                      setShowOther(false)
                    }}
                  />
                </div>
              </div>
            ) : null}

            {picked && trail.length ? (
              <nav aria-label="Folder" className="flex flex-wrap items-center gap-1 text-xs">
                <button type="button" className="font-medium text-[var(--accent-strong)]" onClick={() => setTrail([])}>{picked.label}</button>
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

          <div className="min-h-[180px] flex-1 overflow-y-auto">
            {!picked ? (
              <p className="px-5 py-6 text-center text-sm text-[var(--text-3)]">
                {scopes === null ? '' : 'Nobody on this email is in the CRM yet. Pick a record above.'}
              </p>
            ) : list.status === 'loading' || list.status === 'idle' ? (
              <div className="space-y-3 px-5 py-4" aria-hidden>
                <div className="h-4 w-2/3 animate-pulse rounded-control bg-[var(--surface-2)]" />
                <div className="h-4 w-1/2 animate-pulse rounded-control bg-[var(--surface-2)]" />
              </div>
            ) : list.status === 'error' ? (
              <p className="px-5 py-6 text-sm text-[var(--text-3)]">{list.message}</p>
            ) : (
              <>
                {list.noFolderYet ? (
                  <p className="px-5 pt-4 text-sm text-[var(--text-2)]">
                    {picked.label} has no Drive folder yet. It’s made when you save.
                  </p>
                ) : null}
                {list.folders.length ? (
                  <ul className="divide-y divide-[var(--border)]">
                    {list.folders.map((f) => (
                      <li key={f.id}>
                        <button
                          type="button"
                          className="flex w-full items-center gap-3 px-5 py-2.5 text-left hover:bg-[var(--surface-2)]"
                          onClick={() => { setTrail((t) => [...t, { id: f.id, name: f.name }]); setNewFolder(''); setAddingFolder(false) }}
                        >
                          <span aria-hidden>📁</span>
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--text)]">{f.name}</span>
                          <span className="text-[var(--text-3)]" aria-hidden>›</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : !list.noFolderYet ? (
                  <p className="px-5 pt-4 text-sm text-[var(--text-3)]">No folders inside this one.</p>
                ) : null}
                {list.files ? <p className="px-5 pt-2 text-xs text-[var(--text-3)]">{list.files} file{list.files === 1 ? '' : 's'} already here</p> : null}
                <div className="px-5 py-3">
                  {addingFolder ? (
                    <div className="flex items-center gap-2">
                      <span aria-hidden>📁</span>
                      <input
                        autoFocus
                        aria-label="New folder name"
                        className="os-input min-w-0 flex-1 px-3 py-1.5 text-sm"
                        placeholder="New folder name"
                        value={newFolder}
                        onChange={(e) => setNewFolder(e.target.value)}
                      />
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setAddingFolder(false); setNewFolder('') }}>Cancel</button>
                    </div>
                  ) : (
                    <button type="button" className="text-xs font-medium text-[var(--accent-strong)] hover:underline" onClick={() => setAddingFolder(true)}>
                      + New folder here
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {attachments.length > 1 || Object.keys(progress).length ? (
            <ul className="space-y-1 border-t border-[var(--border)] px-5 py-2 text-xs">
              {attachments.map((a) => {
                const st = progress[a.attachment_id]
                return (
                  <li key={a.attachment_id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[var(--text-2)]">{a.filename}</span>
                    <span className="shrink-0 text-[var(--text-3)]">{a.size_bytes ? formatBytes(a.size_bytes) : ''}</span>
                    <span className={`shrink-0 ${st === 'done' ? 'text-[var(--green-strong)]' : st && st !== 'saving' ? 'text-[var(--red-strong)]' : 'text-[var(--text-3)]'}`}>
                      {st === 'done' ? '✓ Saved' : st === 'saving' ? 'Saving…' : st ? st : ''}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3">
            {result && allDone ? (
              <p className="min-w-0 flex-1 text-xs text-[var(--text-2)]">
                Saved to <span className="font-medium text-[var(--text)]">{result.path}</span>.{' '}
                <a className="font-medium text-[var(--accent-strong)] hover:underline" href={result.folderUrl} target="_blank" rel="noopener noreferrer">Open in Drive</a>
              </p>
            ) : (
              <p className="min-w-0 flex-1 truncate text-xs text-[var(--text-3)]" title={path}>
                {picked ? <>Save to <span className="font-medium text-[var(--text-2)]">{path}</span></> : 'Pick a folder'}
              </p>
            )}
            {allDone ? (
              <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={onClose}>Done</button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm shrink-0" disabled={!picked || busy || (addingFolder && !newFolder.trim())} onClick={() => void save()}>
                {busy ? 'Saving…' : failed ? 'Try again' : 'Save here'}
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}
