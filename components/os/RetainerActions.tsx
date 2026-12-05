'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import type { RetainerStatus } from '@/lib/types'

async function act<T = Record<string, unknown>>(id: string, body: Record<string, unknown>): Promise<T> {
  return apiFetch<T>(`/api/retainers/${id}/actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Buttons on the retainer page. Each one posts an action and refreshes. */
export default function RetainerActions({
  id,
  status,
  directDebit,
  mandateReady,
  hasMandate,
  setupUrl,
  email,
}: {
  id: string
  status: RetainerStatus
  directDebit: boolean
  mandateReady: boolean
  hasMandate: boolean
  setupUrl: string | null
  /** Where client emails go: the retainer's own email, else the contact's. */
  email: string | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [editingEmail, setEditingEmail] = useState(!email)
  const [emailDraft, setEmailDraft] = useState(email ?? '')

  async function run(key: string, body: Record<string, unknown>, success: (res: Record<string, unknown>) => string, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(key)
    setMessage(null)
    try {
      const res = await act(id, body)
      setMessage({ tone: 'ok', text: success(res) })
      router.refresh()
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'That did not work.' })
    } finally {
      setBusy(null)
    }
  }

  async function saveEmail(event: React.FormEvent) {
    event.preventDefault()
    const value = emailDraft.trim()
    if (!value) return
    await run('email_save', { action: 'set_email', email: value }, (r) =>
      r.saved_to_contact ? `Email saved here and on the contact.` : 'Email saved.'
    )
    setEditingEmail(false)
  }

  async function copy() {
    let url = setupUrl
    if (!url) {
      const res = await act<{ url: string }>(id, { action: 'setup_link' })
      url = res.url
    }
    await navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const canEmail = Boolean(email) && !editingEmail

  return (
    <div className="space-y-3">
      {status !== 'cancelled' ? (
        editingEmail ? (
          <form onSubmit={saveEmail} className="space-y-1.5">
            <label htmlFor={`retainer-email-${id}`} className="block text-sm text-[color:var(--text-3)]">
              Client email
            </label>
            <div className="flex gap-2">
              <input
                id={`retainer-email-${id}`}
                type="email"
                required
                value={emailDraft}
                onChange={(e) => setEmailDraft(e.target.value)}
                placeholder="name@company.com"
                className="os-input min-w-0 flex-1 px-3 py-1.5 text-sm"
              />
              <button type="submit" disabled={busy !== null || !emailDraft.trim()} className="btn btn-primary btn-sm">
                {busy === 'email_save' ? 'Saving' : 'Save'}
              </button>
              {email ? (
                <button
                  type="button"
                  onClick={() => {
                    setEmailDraft(email)
                    setEditingEmail(false)
                  }}
                  className="btn btn-ghost btn-sm"
                >
                  Cancel
                </button>
              ) : null}
            </div>
            {!email ? <p className="text-xs text-[color:var(--text-3)]">Used for the Direct Debit link and invoices. Also saved to the contact if it has no email.</p> : null}
          </form>
        ) : (
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-[color:var(--text-3)]">Client email</span>
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate font-medium text-[color:var(--text)]">{email}</span>
              <button type="button" onClick={() => setEditingEmail(true)} className="shrink-0 text-xs text-[color:var(--accent-strong)] hover:underline">
                Change
              </button>
            </span>
          </div>
        )
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Link href={`/retainers/${id}/edit`} className="btn btn-ghost btn-sm">
          Edit
        </Link>
        {status !== 'cancelled' ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              run('raise', { action: 'raise_now' }, (r) => (r.created ? (r.sent ? 'Invoice raised and emailed.' : 'Invoice raised as a draft.') : 'That month was already invoiced.'), 'Raise the next invoice now?')
            }
            className="btn btn-ghost btn-sm"
          >
            {busy === 'raise' ? 'Raising' : 'Raise next invoice now'}
          </button>
        ) : null}
        {directDebit && !mandateReady && status !== 'cancelled' ? (
          <>
            <button
              type="button"
              disabled={busy !== null || !canEmail}
              title={canEmail ? undefined : 'Add the client email first'}
              onClick={() => run('email', { action: 'email_setup_link' }, (r) => `Setup link emailed to ${String(r.sent_to)}.`)}
              className="btn btn-primary btn-sm"
            >
              {busy === 'email' ? 'Sending' : 'Email Direct Debit link'}
            </button>
            <button type="button" onClick={copy} className="btn btn-ghost btn-sm">
              {copied ? 'Copied' : 'Copy setup link'}
            </button>
          </>
        ) : null}
        {hasMandate ? (
          <button type="button" disabled={busy !== null} onClick={() => run('refresh', { action: 'refresh_mandate' }, () => 'Direct Debit status refreshed.')} className="btn btn-ghost btn-sm">
            Refresh Direct Debit
          </button>
        ) : null}
        {status === 'active' ? (
          <button type="button" disabled={busy !== null} onClick={() => run('pause', { action: 'pause' }, () => 'Paused. No invoices until you resume.')} className="btn btn-ghost btn-sm">
            Pause
          </button>
        ) : null}
        {status === 'paused' ? (
          <button type="button" disabled={busy !== null} onClick={() => run('resume', { action: 'resume' }, () => 'Resumed.')} className="btn btn-ghost btn-sm">
            Resume
          </button>
        ) : null}
        {status !== 'cancelled' ? (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              run(
                'cancel',
                { action: 'cancel', cancel_mandate: true },
                () => 'Retainer cancelled.',
                'Cancel this retainer? No more invoices will be raised and the Direct Debit mandate is cancelled with GoCardless.'
              )
            }
            className="btn btn-ghost btn-sm text-[color:var(--red-strong)]"
          >
            Cancel retainer
          </button>
        ) : null}
      </div>
      {message ? (
        <p className={`text-sm ${message.tone === 'ok' ? 'text-[color:var(--emerald-strong)]' : 'text-[color:var(--red-strong)]'}`}>{message.text}</p>
      ) : null}
    </div>
  )
}

/** "Collect now" on one unpaid invoice. */
export function CollectButton({ retainerId, invoiceId }: { retainerId: string; invoiceId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setNote(null)
          try {
            const res = await act<{ chargeDate: string; already: boolean }>(retainerId, { action: 'collect', invoice_id: invoiceId })
            setNote(res.already ? 'Already being collected' : `Collecting on ${res.chargeDate}`)
            router.refresh()
          } catch (err) {
            setNote(err instanceof Error ? err.message : 'Could not collect')
          } finally {
            setBusy(false)
          }
        }}
        className="btn btn-ghost btn-sm"
      >
        {busy ? 'Collecting' : 'Collect by Direct Debit'}
      </button>
      {note ? <span className="text-xs text-[color:var(--text-3)]">{note}</span> : null}
    </span>
  )
}
