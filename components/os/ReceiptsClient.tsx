'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { formatCurrencyWithCode } from '@/lib/format'
import type { ExpenseAccountOption } from '@/lib/books/expense-accounts'
import ExpenseAccountSelect from '@/components/os/ExpenseAccountSelect'
import type { Receipt, ReceiptCandidateView } from '@/lib/receipts/types'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/London' })
const timeFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })

function fmtDate(iso: string | null): string {
  return iso ? dateFmt.format(new Date(`${iso.slice(0, 10)}T12:00:00Z`)) : 'No date'
}

/**
 * Phone photos are large and iPhones take HEIC. Redraw any photo as a JPEG at
 * most 2000px on the long side, which Claude reads and which stays well under
 * the 5 MB image limit. PDFs pass through as they are.
 */
async function prepareFile(file: File): Promise<File> {
  if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) return file
  if (file.type === 'image/jpeg' && file.size < 1.5 * 1024 * 1024) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    // The browser cannot decode it (HEIC outside Safari): send it as it is.
    return file
  }
}

const STATUS: Record<Receipt['status'], { label: string; tone: string }> = {
  processing: { label: 'Reading', tone: 'bg-[var(--surface-2)] text-[color:var(--text-2)]' },
  unmatched: { label: 'No bank line yet', tone: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]' },
  suggested: { label: 'Check the match', tone: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' },
  matched: { label: 'Matched', tone: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' },
  dismissed: { label: 'Dismissed', tone: 'bg-[var(--surface-2)] text-[color:var(--text-3)]' },
  failed: { label: 'Needs details', tone: 'bg-[var(--red-dim)] text-[var(--red-strong)]' },
}

type MatchedLine = { label: string; date: string; amount: number; currency: string; review_status: string }

export default function ReceiptsClient({
  tab,
  tabs,
  receipts,
  candidates,
  matchedLines,
  accounts,
  address,
  googleConnected,
  emailCheckedAt,
  emailError,
  reviewCount,
  autoCount,
}: {
  tab: string
  tabs: Array<{ value: string; label: string }>
  receipts: Receipt[]
  candidates: Record<string, ReceiptCandidateView[]>
  matchedLines: Record<string, MatchedLine>
  accounts: ExpenseAccountOption[]
  address: string | null
  googleConnected: boolean
  emailCheckedAt: string | null
  emailError: string | null
  reviewCount: number
  autoCount: number
}) {
  const router = useRouter()
  const cameraRef = useRef<HTMLInputElement>(null)
  const filesRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)

  async function upload(list: FileList | null) {
    const files = Array.from(list ?? [])
    if (files.length === 0) return
    setUploading(files.length)
    try {
      const form = new FormData()
      for (const f of files) form.append('file', await prepareFile(f))
      const res = await fetch('/api/receipts', { method: 'POST', body: form })
      const data = (await res.json().catch(() => ({}))) as { error?: string; results?: Array<{ name: string; receipt?: Receipt; error?: string }> }
      if (!data.results) throw new Error(data.error || 'Upload failed')
      for (const r of data.results) {
        if (r.error) toast.error(`${r.name}: ${r.error}`)
        else if (r.receipt?.status === 'matched') toast.success(`${r.receipt.supplier ?? r.name}: matched to the bank payment`)
        else if (r.receipt?.status === 'suggested') toast(`${r.receipt.supplier ?? r.name}: check the suggested match`)
        else if (r.receipt?.status === 'failed') toast.error(`${r.name}: ${r.receipt.extraction_error ?? 'could not be read'}`)
        else toast(`${r.receipt?.supplier ?? r.name}: no bank line yet. It will be checked again as payments arrive.`)
      }
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(0)
      if (cameraRef.current) cameraRef.current.value = ''
      if (filesRef.current) filesRef.current.value = ''
    }
  }

  async function act(id: string, body: Record<string, unknown>, done: string, method: 'PATCH' | 'DELETE' = 'PATCH') {
    setBusyId(id)
    try {
      const res = await fetch(`/api/receipts/${id}`, {
        method,
        headers: method === 'PATCH' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'PATCH' ? JSON.stringify(body) : undefined,
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; receipt?: Receipt }
      if (!res.ok) throw new Error(data.error || 'Failed')
      toast.success(data.receipt?.status === 'matched' && body.action !== 'match' && body.action !== 'expense' ? 'Matched to the bank payment.' : done)
      router.refresh()
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed')
      return false
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="os-card p-5 lg:col-span-2">
          <p className="text-sm font-medium text-[color:var(--text)]">Add receipts</p>
          <p className="mt-1 text-sm text-[color:var(--text-3)]">Each one is read and matched as it uploads.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={uploading > 0} onClick={() => cameraRef.current?.click()}>
              {uploading > 0 ? `Reading ${uploading} receipt${uploading === 1 ? '' : 's'}…` : 'Take a photo'}
            </button>
            <button type="button" className="btn btn-ghost" disabled={uploading > 0} onClick={() => filesRef.current?.click()}>
              Upload files
            </button>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => upload(e.target.files)} />
            <input ref={filesRef} type="file" accept="image/*,application/pdf,.heic" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          </div>
          <div className="mt-5 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4 text-sm">
            <p className="font-medium text-[color:var(--text)]">Or email them in</p>
            {address ? (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[color:var(--text-2)]">
                Forward or send receipts to
                <button
                  type="button"
                  className="rounded-pill border border-[color:var(--border)] px-3 py-1 font-mono text-xs text-[color:var(--text)] hover:border-[color:var(--accent)]"
                  onClick={() => navigator.clipboard.writeText(address).then(() => toast.success('Address copied'))}
                  title="Copy"
                >
                  {address}
                </button>
                or label any email <span className="font-medium">Receipts</span> in Gmail.
              </p>
            ) : (
              <p className="mt-1 text-[color:var(--text-2)]">
                {googleConnected ? 'Label any email Receipts in Gmail.' : 'Connect Google in Settings to email receipts in.'}
              </p>
            )}
            <p className="mt-1 text-xs text-[color:var(--text-3)]">
              {emailError
                ? `Last check failed: ${emailError}`
                : emailCheckedAt
                  ? `Checked every 10 minutes. Last checked ${timeFmt.format(new Date(emailCheckedAt))}.`
                  : 'Checked every 10 minutes.'}
            </p>
          </div>
        </div>
        <div className="os-card grid grid-cols-2 gap-4 p-5 lg:grid-cols-1">
          <div>
            <p className="text-xs uppercase tracking-wide text-[color:var(--text-3)]">To review</p>
            <p className="mt-1 text-2xl font-semibold text-[color:var(--text)]">{reviewCount}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-[color:var(--text-3)]">Matched automatically this month</p>
            <p className="mt-1 text-2xl font-semibold text-[color:var(--text)]">{autoCount}</p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.value}
            href={t.value === 'review' ? '/expenses/receipts' : `/expenses/receipts?tab=${t.value}`}
            className={`rounded-pill border px-4 py-2 text-sm transition ${
              tab === t.value
                ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)] hover:text-[color:var(--text)]'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {receipts.length === 0 ? (
        <div className="os-card p-8 text-center text-sm text-[color:var(--text-3)]">
          {tab === 'review' ? 'Nothing to review. Matched receipts are on the Matched tab.' : 'No receipts here.'}
        </div>
      ) : (
        <div className="space-y-3">
          {receipts.map((r) => (
            <ReceiptCard
              key={r.id}
              receipt={r}
              candidates={candidates[r.id] ?? []}
              matchedLine={matchedLines[r.id] ?? null}
              accounts={accounts}
              busy={busyId === r.id}
              act={act}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function ReceiptCard({
  receipt: r,
  candidates,
  matchedLine,
  accounts,
  busy,
  act,
}: {
  receipt: Receipt
  candidates: ReceiptCandidateView[]
  matchedLine: MatchedLine | null
  accounts: ExpenseAccountOption[]
  busy: boolean
  act: (id: string, body: Record<string, unknown>, done: string, method?: 'PATCH' | 'DELETE') => Promise<boolean>
}) {
  const [editing, setEditing] = useState(r.status === 'failed' && r.total == null && r.extraction_error !== 'This does not look like a receipt.')
  const [personal, setPersonal] = useState(false)
  const [form, setForm] = useState({
    supplier: r.supplier ?? '',
    receipt_date: r.receipt_date ?? '',
    total: r.total != null ? r.total.toFixed(2) : '',
    currency: r.currency ?? 'GBP',
    vat_amount: r.vat_amount != null ? r.vat_amount.toFixed(2) : '',
    account_code: r.account_code ?? '',
  })
  const accountName = accounts.find((a) => a.code === r.account_code)?.name
  const status = STATUS[r.status]
  const open = r.status !== 'matched' && r.status !== 'dismissed'
  const isImage = (r.mime_type ?? '').startsWith('image/') && r.mime_type !== 'image/heic'

  return (
    <div className="os-card p-4 sm:p-5">
      <div className="flex gap-3 sm:gap-4">
        <a
          href={`/api/receipts/${r.id}/file`}
          target="_blank"
          rel="noreferrer"
          className="flex h-16 w-12 shrink-0 sm:h-20 sm:w-16 items-center justify-center overflow-hidden rounded-lg border border-[color:var(--border)] bg-[var(--surface-2)] text-xs font-medium text-[color:var(--text-3)]"
          title="Open the receipt"
        >
          {isImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/receipts/${r.id}/file`} alt="" className="h-full w-full object-cover" />
          ) : r.mime_type === 'application/pdf' ? (
            'PDF'
          ) : (
            'Email'
          )}
        </a>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate font-medium text-[color:var(--text)]">{r.supplier ?? r.file_name ?? 'Receipt'}</p>
              <p className="text-sm text-[color:var(--text-2)]">
                {fmtDate(r.receipt_date)}
                {r.description ? ` · ${r.description}` : ''}
              </p>
            </div>
            <div className="text-right">
              <p className="font-semibold text-[color:var(--text)]">{r.total != null ? formatCurrencyWithCode(r.total, r.currency ?? 'GBP') : '—'}</p>
              <span className={`mt-1 inline-block rounded-pill px-2 py-0.5 text-xs font-medium ${status.tone}`}>{status.label}</span>
            </div>
          </div>
          <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-[color:var(--text-3)]">
            {r.vat_amount != null ? <span>VAT {formatCurrencyWithCode(r.vat_amount, r.currency ?? 'GBP')}{r.vat_rate_percent != null ? ` (${r.vat_rate_percent}%)` : ''}</span> : <span>No VAT shown</span>}
            {r.account_code ? <span>{r.account_code} {accountName ?? ''}</span> : null}
            <span>{r.source === 'email' ? `Emailed${r.email_from ? ` by ${r.email_from.replace(/<.*>/, '').trim() || r.email_from}` : ''}` : 'Uploaded'}</span>
            {r.extraction_confidence && r.extraction_confidence !== 'high' ? <span>Read with {r.extraction_confidence} confidence</span> : null}
          </p>
          {r.extraction_error && r.status !== 'matched' ? <p className="mt-2 text-sm text-[var(--red-strong)]">{r.extraction_error}</p> : null}

          {r.status === 'matched' ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              {matchedLine ? (
                <span className="text-[color:var(--text-2)]">
                  On <span className="font-medium text-[color:var(--text)]">{matchedLine.label}</span>, {fmtDate(matchedLine.date)},{' '}
                  {formatCurrencyWithCode(matchedLine.amount, matchedLine.currency)}
                  <span className="text-[color:var(--text-3)]"> · {r.matched_by === 'auto' ? `matched automatically (${r.match_reason ?? ''})` : 'matched by hand'}</span>
                </span>
              ) : r.expense_id ? (
                <span className="text-[color:var(--text-2)]">{r.match_reason ?? 'Added as an expense'}</span>
              ) : null}
              {matchedLine ? (
                <Link href={matchedLine.review_status === 'new' ? '/expenses/bank' : `/expenses/bank?tab=${matchedLine.review_status}`} className="btn btn-ghost btn-sm">
                  Bank feed
                </Link>
              ) : null}
              {r.expense_id ? (
                <Link href={`/expenses/${r.expense_id}`} className="btn btn-ghost btn-sm">
                  View expense
                </Link>
              ) : null}
              {r.bank_transaction_id ? (
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(r.id, { action: 'unmatch' }, 'Unmatched. It will not be put on that line again.')}>
                  Unmatch
                </button>
              ) : null}
            </div>
          ) : null}

          {open && candidates.length > 0 ? (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-[color:var(--text-3)]">{r.status === 'suggested' ? 'Likely bank payment' : 'Possible bank payments'}</p>
              {candidates.slice(0, 3).map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--border)] px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="text-[color:var(--text)]">
                      <span className="font-medium">{c.label}</span> · {fmtDate(c.date)} · {formatCurrencyWithCode(c.amount, c.currency)}
                    </p>
                    <p className="text-xs text-[color:var(--text-3)]">
                      {c.reason}
                      {c.has_receipt ? ' · keeps its existing receipt file' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => act(r.id, { action: 'match', bank_transaction_id: c.id }, 'Matched. The receipt is on the bank line.')}
                  >
                    Match
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {open && r.status === 'unmatched' && candidates.length === 0 && r.total != null ? (
            <p className="mt-2 text-sm text-[color:var(--text-3)]">No payment for this amount yet. It is checked again every 10 minutes as bank lines arrive.</p>
          ) : null}

          {open && editing ? (
            <form
              className="mt-3 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3"
              onSubmit={async (e) => {
                e.preventDefault()
                const ok = await act(r.id, { action: 'update', ...form }, 'Saved.')
                if (ok) setEditing(false)
              }}
            >
              <input className="os-input w-full min-w-0" placeholder="Supplier" value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} aria-label="Supplier" />
              <input className="os-input w-full min-w-0" type="date" value={form.receipt_date} onChange={(e) => setForm({ ...form, receipt_date: e.target.value })} aria-label="Date" />
              <div className="flex gap-2">
                <input className="os-input w-20 min-w-0" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} aria-label="Currency" />
                <input className="os-input min-w-0 flex-1" inputMode="decimal" placeholder="Total" value={form.total} onChange={(e) => setForm({ ...form, total: e.target.value })} aria-label="Total" />
              </div>
              <input className="os-input w-full min-w-0" inputMode="decimal" placeholder="VAT (blank if none)" value={form.vat_amount} onChange={(e) => setForm({ ...form, vat_amount: e.target.value })} aria-label="VAT" />
              <ExpenseAccountSelect options={accounts} value={form.account_code} onChange={(code) => setForm({ ...form, account_code: code })} placeholder="Account" className="os-select w-full sm:col-span-1" />
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                  Save and match
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : null}

          {open && personal ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ExpenseAccountSelect options={accounts} value={form.account_code || r.account_code || '6900'} onChange={(code) => setForm({ ...form, account_code: code })} className="os-select" />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => act(r.id, { action: 'expense', account_code: form.account_code || r.account_code || '6900' }, 'Added as an expense paid personally.')}
              >
                Add expense
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPersonal(false)}>
                Cancel
              </button>
              <p className="w-full text-xs text-[color:var(--text-3)]">Books credits the director&apos;s loan account, as it was paid from your own money.</p>
            </div>
          ) : null}

          {open && !editing && !personal && r.status !== 'processing' ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
                Edit details
              </button>
              {r.total != null && r.receipt_date ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPersonal(true)}>
                  Paid personally
                </button>
              ) : null}
              {r.status === 'failed' ? (
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(r.id, { action: 'retry' }, 'Read again.')}>
                  Read again
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(r.id, { action: 'dismiss' }, 'Dismissed.')}>
                Dismiss
              </button>
            </div>
          ) : null}

          {r.status === 'dismissed' ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(r.id, { action: 'reopen' }, 'Back in review.')}>
                Reopen
              </button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(r.id, {}, 'Deleted.', 'DELETE')}>
                Delete
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
