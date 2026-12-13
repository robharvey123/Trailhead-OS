'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import type { ContractStatus } from '@/lib/contracts/types'

/** Header actions on an agreement: issue, email the link, copy it, void, delete. */
export default function ContractActions({
  id,
  status,
  signUrl,
  clientEmail,
  driveUrl,
}: {
  id: string
  status: ContractStatus
  signUrl: string | null
  clientEmail: string | null
  driveUrl: string | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key)
    setError(null)
    setNote(null)
    try {
      await fn()
      if (done) setNote(done)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(null)
    }
  }

  const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {status === 'draft' ? (
          <>
            <a href={`/contracts/${id}?edit=1`} className="btn btn-ghost">
              Edit
            </a>
            <a href={`/api/contracts/${id}/pdf`} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">
              Preview PDF
            </a>
            <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => run('issue', () => post(`/api/contracts/${id}/issue`, { email: false }), 'Issued. Copy the link or email it.')}>
              {busy === 'issue' ? 'Issuing…' : 'Issue'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== null || !clientEmail}
              title={clientEmail ? `Email the signing link to ${clientEmail}` : 'Add the client email first'}
              onClick={() => {
                if (!window.confirm(`Issue this agreement and email the signing link to ${clientEmail}?`)) return
                void run('email', () => post(`/api/contracts/${id}/issue`, { email: true }), `Sent to ${clientEmail}.`)
              }}
            >
              {busy === 'email' ? 'Sending…' : 'Issue and email'}
            </button>
            <button
              type="button"
              className="btn btn-text text-[color:var(--red-strong)]"
              disabled={busy !== null}
              onClick={() => {
                if (!window.confirm('Delete this draft?')) return
                void run('delete', async () => {
                  await apiFetch(`/api/contracts/${id}`, { method: 'DELETE' })
                  router.push('/contracts')
                })
              }}
            >
              Delete
            </button>
          </>
        ) : null}

        {status === 'issued' ? (
          <>
            {signUrl ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  void navigator.clipboard.writeText(signUrl).then(() => setNote('Link copied.'))
                }}
              >
                Copy link
              </button>
            ) : null}
            <a href={`/api/contracts/${id}/pdf`} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">
              PDF
            </a>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== null || !clientEmail}
              onClick={() => {
                if (!window.confirm(`Email the signing link to ${clientEmail}?`)) return
                void run('email', () => post(`/api/contracts/${id}/issue`, { email: true }), `Sent to ${clientEmail}.`)
              }}
            >
              {busy === 'email' ? 'Sending…' : 'Email link'}
            </button>
          </>
        ) : null}

        {status === 'signed' ? (
          <>
            {driveUrl ? (
              <a href={driveUrl} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">
                Open in Drive
              </a>
            ) : (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy !== null}
                onClick={() => run('drive', () => post(`/api/contracts/${id}/drive`, {}), 'Filed to Google Drive.')}
              >
                {busy === 'drive' ? 'Filing…' : 'Save to Drive'}
              </button>
            )}
            <a href={`/api/contracts/${id}/pdf`} className="btn btn-primary">
              Download signed PDF
            </a>
          </>
        ) : null}

        {status === 'issued' || status === 'signed' ? (
          <button
            type="button"
            className="btn btn-text text-[color:var(--red-strong)]"
            disabled={busy !== null}
            onClick={() => {
              const reason = window.prompt(status === 'signed' ? 'Void a signed agreement? Give a reason (kept on record).' : 'Void this agreement? The signing link stops working. Reason (optional):')
              if (reason === null) return
              void run('void', () => post(`/api/contracts/${id}/void`, { reason: reason || null }), 'Voided.')
            }}
          >
            Void
          </button>
        ) : null}
      </div>
      {error ? <p className="text-sm text-[color:var(--red-strong)]">{error}</p> : null}
      {note ? <p className="text-sm text-[color:var(--text-2)]">{note}</p> : null}
    </div>
  )
}
