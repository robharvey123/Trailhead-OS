'use client'

import { useEffect, useState } from 'react'
import { formatBytes, formatDate } from '@/lib/documents/format'

export type PreviewableDriveFile = {
  id: string
  name: string
  mimeType: string
  size: number | null
  modifiedTime: string | null
  webViewLink: string | null
  modifiedBy: string | null
}

function withAuthUser(url: string, email: string | null): string {
  if (!email) return url
  return `${url}${url.includes('?') ? '&' : '?'}authuser=${encodeURIComponent(email)}`
}

/**
 * Right-hand drawer that opens a Drive file inside the OS.
 *
 * PDFs and images stream through our own route, so they show even when the
 * browser isn't signed in to Google. Everything else (Word, Excel, PowerPoint,
 * Google Docs, Sheets, Slides, video) uses Drive's own embedded viewer, which
 * needs the browser signed in to a Trailhead Google account with access.
 * "Open in Drive" is there for editing.
 */
export default function DriveFilePreview({
  file,
  streamUrl,
  label,
  viewerEmail,
  onClose,
}: {
  file: PreviewableDriveFile | null
  /** Our streaming route for this file (adds ?preview=1 for inline). */
  streamUrl: (fileId: string) => string
  label: (mime: string) => string
  viewerEmail: string | null
  onClose: () => void
}) {
  const open = !!file
  const [shown, setShown] = useState<PreviewableDriveFile | null>(file)
  if (file && file !== shown) setShown(file)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const loaded = !!shown && loadedId === shown.id

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const native = !!shown && shown.mimeType.startsWith('application/vnd.google-apps.')
  const isImage = !!shown && shown.mimeType.startsWith('image/')
  const isPdf = !!shown && shown.mimeType === 'application/pdf'
  const embedUrl = shown ? withAuthUser(`https://drive.google.com/file/d/${shown.id}/preview`, viewerEmail) : ''
  const driveUrl = shown?.webViewLink ? withAuthUser(shown.webViewLink, viewerEmail) : null

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden
        className={`fixed inset-0 z-40 bg-[var(--navy)]/45 transition-opacity duration-200 ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={shown ? `Preview: ${shown.name}` : 'Preview'}
        className={`fixed right-0 top-0 z-50 flex h-full w-full flex-col bg-[var(--surface)] shadow-[var(--shadow-lg)] transition-transform duration-200 ease-out sm:w-[640px] lg:w-[880px] ${open ? 'translate-x-0' : 'translate-x-full'}`}
      >
        {shown ? (
          <>
            <div className="flex items-start justify-between gap-3 border-b border-[color:var(--border)] px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[color:var(--text)]" title={shown.name}>
                  {shown.name}
                </p>
                <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
                  {label(shown.mimeType)}
                  {shown.size ? ` · ${formatBytes(shown.size)}` : ''}
                  {shown.modifiedTime ? ` · ${formatDate(shown.modifiedTime)}` : ''}
                  {shown.modifiedBy ? ` · ${shown.modifiedBy}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {driveUrl ? (
                  <a href={driveUrl} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
                    {native ? 'Edit in Drive' : 'Open in Drive'}
                  </a>
                ) : null}
                {!native ? (
                  <a href={streamUrl(shown.id)} className="btn btn-ghost btn-sm">
                    Download
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close preview"
                  className="rounded-control border border-[color:var(--border)] px-2.5 py-1.5 text-xs text-[color:var(--text-2)] hover:text-[color:var(--text)]"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="relative flex-1 overflow-auto bg-[var(--surface-2)]">
              {!loaded ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="h-40 w-64 animate-pulse rounded-card bg-[var(--surface)]" />
                </div>
              ) : null}
              {isImage ? (
                <div className="flex h-full items-center justify-center p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    key={shown.id}
                    src={`${streamUrl(shown.id)}&preview=1`}
                    alt={shown.name}
                    onLoad={() => setLoadedId(shown.id)}
                    className={`max-h-full max-w-full object-contain ${loaded ? '' : 'invisible'}`}
                  />
                </div>
              ) : (
                <iframe
                  key={shown.id}
                  src={isPdf ? `${streamUrl(shown.id)}&preview=1#toolbar=1&view=FitH` : embedUrl}
                  title={shown.name}
                  onLoad={() => setLoadedId(shown.id)}
                  allow="autoplay"
                  className={`h-full w-full border-0 ${loaded ? '' : 'invisible'}`}
                />
              )}
            </div>
            {!isImage && !isPdf ? (
              <p className="border-t border-[color:var(--border)] px-4 py-2 text-[11px] text-[color:var(--text-3)]">
                Shown with Google’s viewer. If it asks you to sign in, use your Trailhead Google account, or open it in Drive.
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  )
}
