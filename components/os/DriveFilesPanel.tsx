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
  | { status: 'ready'; folderId: string; rootFolderId: string; folderUrl: string; files: DriveFile[]; canDelete: boolean; viewerEmail: string | null }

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
 */
export default function DriveFilesPanel({
  target,
  id,
  title = 'Google Drive',
  description,
  onChange,
}: {
  target: 'engagement' | 'project'
  id: string
  title?: string
  description?: string
  onChange?: () => void
}) {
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
      <header className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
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
          {ready ? (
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

      {error ? <p className="mx-4 mt-3 rounded-md bg-[var(--red-soft,#fdecec)] px-3 py-2 text-xs text-[color:var(--red,#b42318)] sm:mx-5">{error}</p> : null}
      {uploading ? <p className="px-4 pt-3 text-xs text-[color:var(--text-3)] sm:px-5">Saving {uploading} to Drive…</p> : null}

      {trail.length ? (
        <nav aria-label="Folder" className="flex flex-wrap items-center gap-1 px-4 pt-3 text-xs sm:px-5">
          <button type="button" className="font-medium text-[color:var(--accent-strong)]" onClick={() => goTo(0)}>
            {title}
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
          <div className="space-y-2 px-4 py-4 sm:px-5">
            <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--surface-2)]" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-[var(--surface-2)]" />
          </div>
        ) : state.status === 'error' ? (
          <p className="px-4 py-4 text-sm text-[color:var(--text-3)] sm:px-5">
            {state.message}{' '}
            <button type="button" className="font-medium text-[color:var(--accent-strong)]" onClick={() => void load()}>
              Try again
            </button>
          </p>
        ) : state.files.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-[color:var(--text-3)] sm:px-5">Nothing in this folder yet.</p>
        ) : (
          <ul className="divide-y divide-[color:var(--border)]">
            {state.files.map((f) => (
              <li key={f.id} className="group flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--surface-2)] sm:px-5">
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
                <span className="flex shrink-0 gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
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
