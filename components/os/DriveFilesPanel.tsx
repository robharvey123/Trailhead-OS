'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { formatBytes, formatDate } from '@/lib/documents/format'
import DriveFilePreview from '@/components/os/DriveFilePreview'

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

type FolderState =
  | { status: 'loading' }
  | { status: 'off' }
  | { status: 'error'; message: string }
  | { status: 'ready'; folderId: string | null; rootFolderId: string | null; folderUrl: string | null; files: DriveFile[]; canDelete: boolean; viewerEmail: string | null }

export type DriveTargetKind = 'account' | 'contact' | 'engagement' | 'project'

/** Another record's folder the panel can switch to (the client's folder from a project, a project's from an account). */
export type DriveScope = { target: DriveTargetKind; id: string; label: string; kind?: string }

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

function kindLabel(mime: string): string {
  return KIND.find(([re]) => re.test(mime))?.[1] ?? 'File'
}

/**
 * The record's Google Drive folder: lists what is in it (including anything
 * dropped straight into Drive), uploads into it and opens it in Drive.
 * Uploads go browser → signed storage URL → server → Drive, so large files
 * never pass through a function body.
 *
 * `related` adds chips for other records' folders (the client's folder on a
 * project, the projects and engagements on an account), so one panel shows
 * everything for the relationship.
 */
export default function DriveFilesPanel({
  target: ownTarget,
  id: ownId,
  title = 'Google Drive',
  description,
  ownLabel,
  related = [],
  compact = false,
  onChange,
}: {
  target: DriveTargetKind
  id: string
  title?: string
  description?: string
  /** Chip label for the record's own folder when there are related folders. */
  ownLabel?: string
  related?: DriveScope[]
  /** Narrow layout for a side rail. */
  compact?: boolean
  onChange?: () => void
}) {
  const scopes: DriveScope[] = [{ target: ownTarget, id: ownId, label: ownLabel ?? 'This record' }, ...related.filter((r) => !(r.target === ownTarget && r.id === ownId))]
  const [scopeIndex, setScopeIndex] = useState(0)
  const scope = scopes[Math.min(scopeIndex, scopes.length - 1)]
  const target = scope.target
  const id = scope.id
  const [state, setState] = useState<FolderState>({ status: 'loading' })
  const [uploading, setUploading] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // Folders opened inside the record's folder, outermost first (empty = the record's folder).
  const [trail, setTrail] = useState<Array<{ id: string; name: string }>>([])
  const [preview, setPreview] = useState<DriveFile | null>(null)
  const query = `target=${target}&id=${encodeURIComponent(id)}`
  const current = trail.length ? trail[trail.length - 1].id : null

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/drive/folder?${query}${current ? `&folder=${encodeURIComponent(current)}` : ''}`, { cache: 'no-store' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Could not load the Drive folder')
      if (!body.configured) setState({ status: 'off' })
      else
        setState({
          status: 'ready',
          folderId: body.folderId,
          rootFolderId: body.rootFolderId ?? body.folderId,
          folderUrl: body.folderUrl,
          files: body.files ?? [],
          canDelete: !!body.canDelete,
          viewerEmail: body.viewerEmail ?? null,
        })
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : 'Could not load the Drive folder' })
    }
  }, [query, current])

  function openFolder(f: DriveFile) {
    setState({ status: 'loading' })
    setTrail((t) => [...t, { id: f.id, name: f.name }])
  }

  function switchScope(index: number) {
    if (index === scopeIndex) return
    setState({ status: 'loading' })
    setTrail([])
    setScopeIndex(index)
  }

  function goTo(depth: number) {
    if (depth === trail.length) return
    setState({ status: 'loading' })
    setTrail((t) => t.slice(0, depth))
  }

  useEffect(() => {
    void load()
  }, [load])

  async function upload(files: FileList | File[]) {
    setError('')
    for (const file of Array.from(files)) {
      setUploading(file.name)
      try {
        const start = await fetch('/api/drive/uploads', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ target, id, file_name: file.name, size: file.size }),
        })
        const s = await start.json().catch(() => ({}))
        if (!start.ok) throw new Error(s.error || 'Could not start the upload')
        const put = await fetch(s.upload_url, { method: 'PUT', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file })
        if (!put.ok) throw new Error('Upload failed')
        const done = await fetch('/api/drive/uploads/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ target, id, path: s.path, file_name: file.name, mime_type: file.type, folder_id: current }),
        })
        const d = await done.json().catch(() => ({}))
        if (!done.ok) throw new Error(d.error || 'Upload to Drive failed')
      } catch (err) {
        setError(`${file.name}: ${err instanceof Error ? err.message : 'Upload failed'}`)
        break
      }
    }
    setUploading(null)
    await load()
    onChange?.()
  }

  async function remove(file: DriveFile) {
    if (!window.confirm(`Move "${file.name}" to the Drive bin? It can be restored from Drive for 30 days.`)) return
    setError('')
    const res = await fetch(`/api/drive/files/${file.id}?${query}`, { method: 'DELETE' })
    if (!res.ok) setError((await res.json().catch(() => ({}))).error || 'Delete failed')
    await load()
    onChange?.()
  }

  if (state.status === 'off') {
    return (
      <section className="rounded-card border border-dashed border-[color:var(--border)] px-5 py-4 text-sm text-[color:var(--text-3)]">
        Google Drive isn’t set up yet. Once it is, files here save to the Trailhead Shared Drive.
      </section>
    )
  }

  const ready = state.status === 'ready' ? state : null
  const pad = compact ? 'px-4' : 'px-4 sm:px-5'
  const crumbRoot = scopes.length > 1 ? scope.label : title

  return (
    <section
      className={`os-card overflow-hidden ${dragging ? 'ring-2 ring-[color:var(--accent)]' : ''}`}
      onDragOver={(e) => {
        if (!ready) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (ready && e.dataTransfer.files.length) void upload(e.dataTransfer.files)
      }}
    >
      <header className={`flex flex-wrap items-start justify-between gap-3 pt-4 ${pad}`}>
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[color:var(--text)]">
            <DriveIcon />
            {title}
          </h3>
          <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
            {description ?? 'Saved in the Trailhead Shared Drive. Drop files here, or add them in Drive and they show up here.'}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {ready?.folderUrl ? (
            <a href={ready.folderUrl} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
              Open in Drive
            </a>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" disabled={!ready || !!uploading} onClick={() => inputRef.current?.click()}>
            {uploading ? 'Uploading…' : 'Upload'}
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void upload(e.target.files)
              e.target.value = ''
            }}
          />
        </div>
      </header>

      {scopes.length > 1 ? (
        <div role="tablist" aria-label="Folders" className={`flex flex-wrap gap-1.5 pt-3 ${pad}`}>
          {scopes.map((sc, i) => {
            const active = sc === scope
            return (
              <button
                key={`${sc.target}:${sc.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchScope(i)}
                className={`max-w-full truncate rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[color:var(--accent)] bg-[var(--accent-soft,var(--surface-2))] text-[color:var(--accent-strong)]'
                    : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:bg-[var(--surface-2)]'
                }`}
                title={sc.kind ? `${sc.kind}: ${sc.label}` : sc.label}
              >
                {sc.kind && i > 0 ? <span className="text-[color:var(--text-3)]">{sc.kind} · </span> : null}
                {sc.label}
              </button>
            )
          })}
        </div>
      ) : null}

      {error ? <p className={`mt-3 rounded-md bg-[var(--red-soft,#fdecec)] py-2 text-xs text-[color:var(--red,#b42318)] ${compact ? 'mx-4 px-3' : 'mx-4 px-3 sm:mx-5'}`}>{error}</p> : null}
      {uploading ? <p className={`pt-3 text-xs text-[color:var(--text-3)] ${pad}`}>Saving {uploading} to Drive…</p> : null}

      {trail.length ? (
        <nav aria-label="Folder" className={`flex flex-wrap items-center gap-1 pt-3 text-xs ${pad}`}>
          <button type="button" className="font-medium text-[color:var(--accent-strong)]" onClick={() => goTo(0)}>
            {crumbRoot}
          </button>
          {trail.map((f, i) => (
            <span key={f.id} className="flex items-center gap-1">
              <span className="text-[color:var(--text-3)]">/</span>
              {i === trail.length - 1 ? (
                <span className="font-medium text-[color:var(--text)]">{f.name}</span>
              ) : (
                <button type="button" className="font-medium text-[color:var(--accent-strong)]" onClick={() => goTo(i + 1)}>
                  {f.name}
                </button>
              )}
            </span>
          ))}
        </nav>
      ) : null}

      <div className="mt-3 border-t border-[color:var(--border)]">
        {state.status === 'loading' ? (
          <div className={`space-y-2 py-4 ${pad}`}>
            <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--surface-2)]" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--surface-2)]" />
          </div>
        ) : state.status === 'error' ? (
          <p className={`py-4 text-sm text-[color:var(--text-3)] ${pad}`}>
            {state.message}{' '}
            <button type="button" className="font-medium text-[color:var(--accent-strong)]" onClick={() => void load()}>
              Try again
            </button>
          </p>
        ) : state.files.length === 0 ? (
          <p className={`py-6 text-center text-sm text-[color:var(--text-3)] ${pad}`}>
            {state.rootFolderId ? 'Nothing in this folder yet.' : 'No files yet. The Drive folder is made with the first upload.'}
          </p>
        ) : (
          <ul className="divide-y divide-[color:var(--border)]">
            {state.files.map((f) => (
              <li key={f.id} className={`group flex items-center gap-3 py-2.5 hover:bg-[var(--surface-2)] ${pad}`}>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => (f.isFolder ? openFolder(f) : setPreview(f))} title={f.isFolder ? 'Open folder' : 'Preview'}>
                  <span className="block truncate text-sm font-semibold text-[color:var(--text)]">
                    {f.isFolder ? <FolderIcon /> : null}
                    {f.name}
                  </span>
                  <span className="block text-xs text-[color:var(--text-3)]">
                    {kindLabel(f.mimeType)}
                    {f.modifiedTime ? ` · ${formatDate(f.modifiedTime)}` : ''}
                    {f.modifiedBy ? ` · ${f.modifiedBy}` : ''}
                    {f.size ? ` · ${formatBytes(f.size)}` : ''}
                  </span>
                </button>
                <span className={compact ? 'flex shrink-0 gap-1 sm:hidden sm:group-hover:flex' : 'flex shrink-0 gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100'}>
                  {!f.isFolder && !f.mimeType.startsWith('application/vnd.google-apps.') ? (
                    <a href={`/api/drive/files/${f.id}?${query}`} className="btn btn-ghost btn-sm">
                      Download
                    </a>
                  ) : null}
                  {ready?.canDelete && !f.isFolder ? (
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => void remove(f)}>
                      Delete
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <DriveFilePreview
        file={preview}
        streamUrl={(fileId) => `/api/drive/files/${fileId}?${query}`}
        label={kindLabel}
        viewerEmail={ready?.viewerEmail ?? null}
        onClose={() => setPreview(null)}
      />
    </section>
  )
}

function FolderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" className="mr-1.5 inline-block -translate-y-px align-middle text-[color:var(--text-3)]">
      <path fill="currentColor" d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8z" />
    </svg>
  )
}

function DriveIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path fill="#0F9D58" d="M8.3 3h7.4l7 12.1h-7.4z" />
      <path fill="#4285F4" d="M1.3 15.1 5 21.5h14l-3.7-6.4z" />
      <path fill="#F4B400" d="M8.3 3 1.3 15.1 5 21.5l7-12.1z" />
    </svg>
  )
}
