'use client'

import { useState } from 'react'
import type { EmailAttachmentMeta } from '@/lib/types'
import { formatBytes } from '@/lib/documents/format'
export { otherParties } from '@/lib/mail/other-parties'
import SaveToDriveModal, { type SavedToDrive } from './SaveToDriveModal'

// What a browser can show in a tab (mirrors INLINE_TYPES in the attachment route).
const PREVIEWABLE = /^(application\/pdf|image\/(png|jpe?g|gif|webp|heic|heif)|text\/plain)$/i

type Kind = { label: string; tone: string }
const KINDS: Array<[RegExp, Kind]> = [
  [/pdf$/i, { label: 'PDF', tone: 'bg-[var(--red-dim)] text-[var(--red-strong)]' }],
  [/wordprocessingml|msword|opendocument\.text/i, { label: 'DOC', tone: 'bg-[var(--accent-dim)] text-[var(--accent-strong)]' }],
  [/spreadsheetml|ms-excel|csv|opendocument\.spreadsheet/i, { label: 'XLS', tone: 'bg-[var(--green-dim)] text-[var(--green-strong)]' }],
  [/presentationml|ms-powerpoint|opendocument\.presentation/i, { label: 'PPT', tone: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]' }],
  [/^image\//i, { label: 'IMG', tone: 'bg-[var(--surface-2)] text-[var(--text-2)]' }],
  [/zip|compressed|x-7z|x-rar/i, { label: 'ZIP', tone: 'bg-[var(--surface-2)] text-[var(--text-2)]' }],
  [/calendar/i, { label: 'ICS', tone: 'bg-[var(--surface-2)] text-[var(--text-2)]' }],
]

function kindOf(a: EmailAttachmentMeta): Kind {
  const hit = KINDS.find(([re]) => re.test(a.mime_type || ''))
  if (hit) return hit[1]
  const ext = a.filename.includes('.') ? a.filename.split('.').pop()!.slice(0, 4).toUpperCase() : 'FILE'
  return { label: ext, tone: 'bg-[var(--surface-2)] text-[var(--text-2)]' }
}

const fileUrl = (messageId: string, a: EmailAttachmentMeta) =>
  `/api/gmail/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(a.attachment_id)}`

/**
 * The attachments on one email, shown above the message body so they can't
 * be missed under a long quoted reply. Each file opens (PDFs and pictures in
 * a new tab), downloads, or saves into a Google Drive folder.
 */
export default function MessageAttachments({
  messageId,
  attachments,
  emails,
  accountId,
}: {
  messageId: string
  attachments: EmailAttachmentMeta[]
  /** The other people on the email, to offer their Drive folders first. */
  emails: string[]
  accountId: string | null
}) {
  const [saving, setSaving] = useState<EmailAttachmentMeta[] | null>(null)
  const [saved, setSaved] = useState<Record<string, SavedToDrive>>({})

  if (!attachments.length) return null
  const total = attachments.reduce((n, a) => n + (a.size_bytes || 0), 0)

  return (
    <section aria-label="Attachments" className="mb-3 rounded-card border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
      <div className="mb-2 flex flex-wrap items-center gap-2 px-0.5">
        <span className="text-xs font-semibold text-[var(--text-2)]">
          📎 {attachments.length} attachment{attachments.length === 1 ? '' : 's'}
          {total ? <span className="font-normal text-[var(--text-3)]"> · {formatBytes(total)}</span> : null}
        </span>
        {attachments.length > 1 ? (
          <button type="button" className="ml-auto text-xs font-medium text-[var(--accent-strong)] hover:underline" onClick={() => setSaving(attachments)}>
            Save all to Drive
          </button>
        ) : null}
      </div>
      <ul className="grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]">
        {attachments.map((a) => {
          const kind = kindOf(a)
          const url = fileUrl(messageId, a)
          const canOpen = PREVIEWABLE.test(a.mime_type || '')
          const done = saved[a.attachment_id]
          return (
            <li key={a.attachment_id} className="min-w-0 rounded-control border border-[var(--border)] bg-[var(--bg)] p-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-[10px] font-bold tracking-wide ${kind.tone}`} aria-hidden>
                  {kind.label}
                </span>
                <div className="min-w-0 flex-1">
                  <a
                    href={canOpen ? `${url}?inline=1` : url}
                    target={canOpen ? '_blank' : undefined}
                    rel={canOpen ? 'noopener noreferrer' : undefined}
                    download={canOpen ? undefined : a.filename}
                    className="block truncate text-[13px] font-semibold text-[var(--text)] hover:underline"
                    title={canOpen ? `Open ${a.filename}` : `Download ${a.filename}`}
                  >
                    {a.filename}
                  </a>
                  <span className="block text-[11px] text-[var(--text-3)]">{a.size_bytes ? formatBytes(a.size_bytes) : kind.label}</span>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border)] pt-1.5 text-xs font-medium">
                {canOpen ? (
                  <a className="text-[var(--accent-strong)] hover:underline" href={`${url}?inline=1`} target="_blank" rel="noopener noreferrer">Open</a>
                ) : null}
                <a className="text-[var(--accent-strong)] hover:underline" href={url} download={a.filename}>Download</a>
                {done ? (
                  <a className="truncate text-[var(--green-strong)] hover:underline" href={done.fileUrl ?? done.folderUrl} target="_blank" rel="noopener noreferrer" title={`Saved to ${done.path}`}>
                    ✓ In Drive
                  </a>
                ) : (
                  <button type="button" className="text-[var(--accent-strong)] hover:underline" onClick={() => setSaving([a])} title="Save a copy into a Google Drive folder">
                    Save to Drive
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {saving ? (
        <SaveToDriveModal
          messageId={messageId}
          attachments={saving}
          emails={emails}
          accountId={accountId}
          onSaved={(attachmentId, result) => setSaved((s) => ({ ...s, [attachmentId]: result }))}
          onClose={() => setSaving(null)}
        />
      ) : null}
    </section>
  )
}
