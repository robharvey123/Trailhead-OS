'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { SUBTYPES_BY_TYPE } from '@/lib/books/accounts'
import { ACCOUNT_TYPE_LABELS, SUBTYPE_LABELS, type AccountType } from '@/lib/books/ledger'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

async function send(url: string, method: string, body: unknown) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(data.error || 'Could not save')
  }
}

/** Add an account to the chart. */
export function AddAccountForm() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('expense')
  const [subtype, setSubtype] = useState('overhead')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Add account
      </button>
    )
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await send('/api/books/accounts', 'POST', { code, name, type, subtype })
      setOpen(false)
      setCode('')
      setName('')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="os-card flex flex-wrap items-end gap-3 p-4">
      <label className="text-sm">
        <span className="field-label block">Code</span>
        <input className="os-input w-24" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={4} placeholder="6350" required />
      </label>
      <label className="min-w-[14rem] flex-1 text-sm">
        <span className="field-label block">Name</span>
        <input className="os-input w-full" value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Type</span>
        <select
          className="os-input"
          value={type}
          onChange={(e) => {
            const t = e.target.value as AccountType
            setType(t)
            setSubtype(SUBTYPES_BY_TYPE[t].filter((s) => s !== 'bank')[0])
          }}
        >
          {(Object.keys(SUBTYPES_BY_TYPE) as AccountType[]).map((t) => (
            <option key={t} value={t}>
              {ACCOUNT_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">Group</span>
        <select className="os-input" value={subtype} onChange={(e) => setSubtype(e.target.value)}>
          {SUBTYPES_BY_TYPE[type]
            .filter((s) => s !== 'bank')
            .map((s) => (
              <option key={s} value={s}>
                {SUBTYPE_LABELS[s] ?? s}
              </option>
            ))}
        </select>
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? 'Saving' : 'Save'}
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
    </form>
  )
}

/** Archive or restore a non-system account. */
export function ArchiveButton({ code, archived }: { code: string; archived: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await send('/api/books/accounts', 'PATCH', { code, archived: !archived })
          router.refresh()
        } finally {
          setBusy(false)
        }
      }}
    >
      {archived ? 'Restore' : 'Archive'}
    </button>
  )
}

/** The company's financial year end. */
export function YearEndForm({ month, day, booksStart }: { month: number; day: number; booksStart: string | null }) {
  const router = useRouter()
  const [m, setM] = useState(month)
  const [d, setD] = useState(day)
  const [start, setStart] = useState(booksStart ?? '')
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setState('saving')
    setError(null)
    try {
      await send('/api/books/settings', 'PATCH', { year_end_month: m, year_end_day: d, books_start_date: start || null })
      setState('saved')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
      setState('idle')
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
      <label className="text-sm">
        <span className="field-label block">Year end day</span>
        <input type="number" min={1} max={31} className="os-input w-20" value={d} onChange={(e) => setD(Number(e.target.value))} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Month</span>
        <select className="os-input" value={m} onChange={(e) => setM(Number(e.target.value))}>
          {MONTHS.map((label, i) => (
            <option key={label} value={i + 1}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">Books start (optional)</span>
        <input type="date" className="os-input" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-ghost" disabled={state === 'saving'}>
        {state === 'saving' ? 'Saving' : state === 'saved' ? 'Saved' : 'Save'}
      </button>
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
    </form>
  )
}
