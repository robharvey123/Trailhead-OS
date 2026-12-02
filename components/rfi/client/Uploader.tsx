'use client'

import { useEffect, useRef, useState } from 'react'
import {
  RFI_ACCEPT_ATTR,
  RFI_MAX_FILE_BYTES,
  RFI_MAX_FILES_PER_ITEM,
  formatBytes,
  isAllowedFileName,
} from '@/lib/rfi/logic'

/**
 * One big "Add photos or files" button (camera roll or camera on a phone,
 * drag and drop on a desktop). Each file: ask the server for a signed upload
 * URL, PUT the bytes with progress, then confirm. Originals are stored as
 * they are; previews are made in the browser only.
 */

export interface UploadedFile {
  id: string
  name: string
  size: number
  mime: string | null
  thumb_url: string | null
}

interface InFlight {
  key: string
  name: string
  size: number
  progress: number
  error: string | null
  preview: string | null
}

function putWithProgress(url: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(String(xhr.status))))
    xhr.onerror = () => reject(new Error('network'))
    xhr.send(file)
  })
}

export default function Uploader({
  token,
  itemId,
  single,
  disabled = false,
  files,
  labelledBy,
  onFilesChange,
  onInactive,
  announce,
}: {
  token: string
  itemId: string
  single: boolean
  disabled?: boolean
  files: UploadedFile[]
  labelledBy: string
  onFilesChange: (files: UploadedFile[]) => void
  onInactive: () => void
  announce: (message: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [inFlight, setInFlight] = useState<InFlight[]>([])
  const [dragging, setDragging] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const filesRef = useRef(files)
  useEffect(() => {
    filesRef.current = files
  }, [files])

  const limit = single ? 1 : RFI_MAX_FILES_PER_ITEM

  async function uploadOne(file: File) {
    const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`
    const preview = file.type.startsWith('image/') && !/heic/i.test(file.type) ? URL.createObjectURL(file) : null
    setInFlight((list) => [...list, { key, name: file.name, size: file.size, progress: 0, error: null, preview }])
    const update = (patch: Partial<InFlight>) => setInFlight((list) => list.map((f) => (f.key === key ? { ...f, ...patch } : f)))
    try {
      const start = await fetch(`/api/rfi-link/${token}/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: itemId, file_name: file.name, mime_type: file.type || undefined, size_bytes: file.size }),
      })
      if (start.status === 410) return onInactive()
      const startBody = (await start.json().catch(() => ({}))) as { upload_url?: string; path?: string; error?: string }
      if (!start.ok || !startBody.upload_url || !startBody.path) throw new Error(startBody.error ?? 'The upload could not start. Please try again.')

      await putWithProgress(startBody.upload_url, file, (progress) => update({ progress }))

      const confirm = await fetch(`/api/rfi-link/${token}/upload/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: itemId, path: startBody.path, file_name: file.name, mime_type: file.type || undefined }),
      })
      if (confirm.status === 410) return onInactive()
      const confirmBody = (await confirm.json().catch(() => ({}))) as { file?: UploadedFile; error?: string }
      if (!confirm.ok || !confirmBody.file) throw new Error(confirmBody.error ?? 'The file did not save. Please try again.')

      const saved = { ...confirmBody.file, thumb_url: confirmBody.file.thumb_url ?? preview }
      onFilesChange([...filesRef.current, saved])
      setInFlight((list) => list.filter((f) => f.key !== key))
      announce(`${file.name} uploaded.`)
    } catch (error) {
      const msg =
        error instanceof Error && error.message !== 'network' && !/^\d+$/.test(error.message)
          ? error.message
          : 'That upload did not finish. Check your signal and try again.'
      update({ error: msg })
      announce(`${file.name} did not upload. ${msg}`)
    }
  }

  function accept(list: FileList | File[]) {
    setMessage(null)
    const chosen = Array.from(list)
    const room = limit - filesRef.current.length - inFlight.filter((f) => !f.error).length
    const rejected: string[] = []
    const ok: File[] = []
    for (const file of chosen) {
      if (!isAllowedFileName(file.name)) rejected.push(`${file.name} is a type of file we cannot take.`)
      else if (file.size > RFI_MAX_FILE_BYTES) rejected.push(`${file.name} is bigger than 25 MB.`)
      else ok.push(file)
    }
    if (ok.length > room) {
      rejected.push(single ? 'This question takes one file. Remove the current one first.' : `Only ${Math.max(room, 0)} more file${room === 1 ? '' : 's'} can go here.`)
      ok.splice(Math.max(room, 0))
    }
    if (rejected.length) setMessage(`${rejected.join(' ')} Photos, PDFs, Word, Excel, logo files and zip files up to 25 MB are fine.`)
    // Two at a time keeps a phone on weak signal responsive.
    const queue = [...ok]
    const worker = async () => {
      while (queue.length) await uploadOne(queue.shift() as File)
    }
    void Promise.all([worker(), worker()])
  }

  async function remove(file: UploadedFile) {
    const res = await fetch(`/api/rfi-link/${token}/files/${file.id}`, { method: 'DELETE' })
    if (res.status === 410) return onInactive()
    if (!res.ok) {
      setMessage('That file could not be removed. Please try again.')
      return
    }
    onFilesChange(filesRef.current.filter((f) => f.id !== file.id))
    announce(`${file.name} removed.`)
  }

  const full = files.length >= limit

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (!disabled && e.dataTransfer.files?.length) accept(e.dataTransfer.files)
        }}
        className={`rounded-2xl border-2 border-dashed p-4 text-center ${dragging ? 'border-sky-600 bg-sky-50' : 'border-slate-300 bg-slate-50'}`}
      >
        <input
          ref={input}
          type="file"
          className="sr-only"
          accept={RFI_ACCEPT_ATTR}
          multiple={!single}
          aria-labelledby={labelledBy}
          tabIndex={-1}
          onChange={(e) => {
            if (e.target.files?.length) accept(e.target.files)
            e.target.value = ''
          }}
        />
        <button
          type="button"
          disabled={full || disabled}
          onClick={() => input.current?.click()}
          className="min-h-14 w-full rounded-xl bg-sky-700 px-5 text-[19px] font-semibold text-white hover:bg-sky-800 focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300 disabled:bg-slate-300 disabled:text-slate-600"
        >
          {disabled ? 'Uploads are off in preview' : full ? (single ? 'File added' : 'Limit reached') : single ? 'Add a file' : 'Add photos or files'}
        </button>
        <p className="mt-2 text-[15px] text-slate-600">On a computer you can also drag files here. Up to 25 MB each.</p>
      </div>

      {message ? (
        <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-[16px] text-amber-900">
          {message}
        </p>
      ) : null}

      {files.length > 0 || inFlight.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-2">
              {f.thumb_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.thumb_url} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
              ) : (
                <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[13px] font-bold uppercase text-slate-500">
                  {f.name.split('.').pop()?.slice(0, 4)}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-medium text-slate-900">{f.name}</span>
                <span className="block text-[14px] text-slate-600">{formatBytes(f.size)}</span>
              </span>
              <button
                type="button"
                onClick={() => void remove(f)}
                className="min-h-12 shrink-0 rounded-xl border-2 border-slate-300 px-3 text-[16px] font-semibold text-slate-700"
                aria-label={`Remove ${f.name}`}
              >
                Remove
              </button>
            </li>
          ))}
          {inFlight.map((f) => (
            <li key={f.key} className="rounded-xl border border-slate-200 bg-white p-2">
              <div className="flex items-center gap-3">
                {f.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.preview} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover opacity-70" />
                ) : (
                  <span aria-hidden="true" className="h-14 w-14 shrink-0 rounded-lg bg-slate-100" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-medium text-slate-900">{f.name}</span>
                  <span className="block text-[14px] text-slate-600">{f.error ? f.error : `${formatBytes(f.size)}, ${f.progress}%`}</span>
                </span>
                {f.error ? (
                  <button
                    type="button"
                    onClick={() => setInFlight((list) => list.filter((x) => x.key !== f.key))}
                    className="min-h-12 shrink-0 rounded-xl border-2 border-slate-300 px-3 text-[16px] font-semibold text-slate-700"
                  >
                    Dismiss
                  </button>
                ) : null}
              </div>
              {!f.error ? (
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={f.progress} aria-label={`Uploading ${f.name}`}>
                  <div className="h-full bg-sky-600 transition-[width] motion-reduce:transition-none" style={{ width: `${f.progress}%` }} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
