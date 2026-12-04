'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import type { ImportSummary } from '@/lib/bank-import/import'

/** Import another bank's CSV export into the feed. Safe to repeat: lines already there are skipped. */
export default function BankImportButton() {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [bank, setBank] = useState('Tide')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)

  async function upload(file: File) {
    setBusy(true)
    setError(null)
    setSummary(null)
    try {
      const body = new FormData()
      body.set('file', file)
      body.set('bank', bank)
      const res = await fetch('/api/bank/import', { method: 'POST', body })
      const data = (await res.json().catch(() => ({}))) as { error?: string; summary?: ImportSummary }
      if (!res.ok || !data.summary) throw new Error(data.error || 'Import failed')
      setSummary(data.summary)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
        Import statement
      </button>
    )
  }

  return (
    <div className="os-card w-full space-y-3 p-4 text-left">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="field-label block">Bank</span>
          <input value={bank} onChange={(e) => setBank(e.target.value)} className="os-input w-40" maxLength={40} />
        </label>
        <label className="space-y-1">
          <span className="field-label block">CSV export</span>
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            disabled={busy || !bank.trim()}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void upload(file)
            }}
            className="os-input"
          />
        </label>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      {busy ? <p className="text-sm text-[color:var(--text-3)]">Importing.</p> : null}
      {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
      {summary ? (
        <p className="text-sm text-[color:var(--text-2)]">
          {summary.added} new line{summary.added === 1 ? '' : 's'} from {summary.bank}
          {summary.from ? `, ${summary.from} to ${summary.to}` : ''}. {summary.alreadyThere} already there and skipped.{' '}
          {summary.matchedToInvoices} linked to invoice payments, {summary.matchedToExpenses} to expenses already recorded,{' '}
          {summary.internal} internal transfers left out. To review: {summary.toReviewIn} in, {summary.toReviewOut} out.
        </p>
      ) : (
        <p className="text-xs text-[color:var(--text-3)]">
          Any bank&apos;s CSV with a date and amounts works. Importing the same period twice adds nothing.
        </p>
      )}
    </div>
  )
}
