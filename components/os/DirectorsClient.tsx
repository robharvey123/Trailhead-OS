'use client'

import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import { allocateDividend, type Holder } from '@/lib/books/directors'
import { formatMoney } from '@/lib/money'

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string; status: number }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  return { ok: res.ok, error: data.error, status: res.status }
}

/** Add a shareholder or director. */
export function AddShareholderForm() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [shares, setShares] = useState('0')
  const [shareClass, setShareClass] = useState('Ordinary')
  const [director, setDirector] = useState(false)
  const [loan, setLoan] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Add person
      </button>
    )
  }
  return (
    <form
      className="os-card flex flex-wrap items-end gap-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        const r = await send('/api/books/shareholders', 'POST', { name, address, shares: Number(shares), share_class: shareClass, is_director: director, loan_account: loan })
        setBusy(false)
        if (!r.ok) return setError(r.error ?? 'Could not save')
        setOpen(false)
        router.refresh()
      }}
    >
      <label className="text-sm">
        <span className="field-label block">Name</span>
        <input className="os-input" value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="min-w-[14rem] flex-1 text-sm">
        <span className="field-label block">Address (for vouchers)</span>
        <input className="os-input w-full" value={address} onChange={(e) => setAddress(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Shares</span>
        <input className="os-input w-24" inputMode="numeric" value={shares} onChange={(e) => setShares(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Class</span>
        <input className="os-input w-28" value={shareClass} onChange={(e) => setShareClass(e.target.value)} />
      </label>
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={director} onChange={(e) => setDirector(e.target.checked)} /> Director
      </label>
      <label className="flex items-center gap-1.5 text-sm" title="Their own loan account in the ledger, for dividends, salary and money in and out">
        <input type="checkbox" checked={loan} onChange={(e) => setLoan(e.target.checked)} /> Own loan account
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        Save
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
    </form>
  )
}

/** Edit shares held, or give a loan account. */
export function HolderActions({ id, shares, hasLoan }: { id: string; shares: number; hasLoan: boolean }) {
  const router = useRouter()
  const [value, setValue] = useState(String(shares))
  const [busy, setBusy] = useState(false)
  const save = async (body: Record<string, unknown>) => {
    setBusy(true)
    await send(`/api/books/shareholders/${id}`, 'PATCH', body)
    setBusy(false)
    router.refresh()
  }
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <input className="os-input w-20 text-right" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Shares" />
      {value !== String(shares) ? (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => save({ shares: Number(value) })}>
          Save shares
        </button>
      ) : null}
      {hasLoan ? null : (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => save({ loan_account: true })}>
          Add loan account
        </button>
      )}
    </span>
  )
}

/** Declare a dividend, with the split and the reserves check shown before saving. */
export function DeclareDividendForm({ holders, available, today }: { holders: Holder[]; available: number; today: string }) {
  const router = useRouter()
  const classes = useMemo(() => [...new Set(holders.filter((h) => !h.archived && h.shares > 0).map((h) => h.shareClass))], [holders])
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(today)
  const [shareClass, setShareClass] = useState(classes[0] ?? 'Ordinary')
  const [total, setTotal] = useState('')
  const [note, setNote] = useState('')
  const [override, setOverride] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const split = Number(total) > 0 ? allocateDividend(holders, shareClass, { total: Number(total) }) : null
  const over = split && !('error' in split) && split.total > available

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)} disabled={classes.length === 0}>
        Declare dividend
      </button>
    )
  }
  return (
    <div className="os-card space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="field-label block">Board meeting date</span>
          <input type="date" className="os-input" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="field-label block">Share class</span>
          <select className="os-input" value={shareClass} onChange={(e) => setShareClass(e.target.value)}>
            {classes.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="field-label block">Total (£)</span>
          <input className="os-input w-32 text-right" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
        </label>
        <label className="min-w-[12rem] flex-1 text-sm">
          <span className="field-label block">Note</span>
          <input className="os-input w-full" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <p className="text-sm text-[color:var(--text-2)]">Available to pay out, after estimated corporation tax: {formatMoney(available)}</p>
      {split && 'error' in split ? <p className="text-sm text-[var(--red-strong)]">{split.error}</p> : null}
      {split && !('error' in split) ? (
        <ul className="text-sm">
          {split.allocations.map((a) => (
            <li key={a.shareholderId} className="flex justify-between border-t border-[color:var(--border)] py-1">
              <span>
                {a.name}, {a.shares} shares
              </span>
              <span className="tabular-nums">{formatMoney(a.amount)}</span>
            </li>
          ))}
          <li className="flex justify-between border-t border-[color:var(--border)] py-1 font-semibold">
            <span>{split.perShare} per share</span>
            <span className="tabular-nums">{formatMoney(split.total)}</span>
          </li>
        </ul>
      ) : null}
      {over ? (
        <label className="flex items-start gap-2 text-sm text-[var(--amber-strong)]">
          <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} className="mt-1" />
          This is more than the books show as available. Tick only if the books are behind and you have checked the reserves another way.
        </label>
      ) : null}
      {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !split || 'error' in split || (Boolean(over) && !override)}
          onClick={async () => {
            setBusy(true)
            setError(null)
            const r = await send('/api/books/dividends', 'POST', { declared_on: date, share_class: shareClass, total: Number(total), note, override })
            setBusy(false)
            if (!r.ok) return setError(r.error ?? 'Could not declare')
            setOpen(false)
            setTotal('')
            router.refresh()
          }}
        >
          Declare and post
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/** Record a director's salary for a pay period. */
export function SalaryForm({ holders, today }: { holders: Holder[]; today: string }) {
  const router = useRouter()
  const payable = holders.filter((h) => !h.archived && h.dlaCode)
  const [open, setOpen] = useState(false)
  const [holderId, setHolderId] = useState(payable.find((h) => h.isDirector)?.id ?? payable[0]?.id ?? '')
  const [date, setDate] = useState(today)
  const [gross, setGross] = useState('')
  const [deductions, setDeductions] = useState('')
  const [employerNi, setEmployerNi] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!open) {
    return (
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)} disabled={payable.length === 0}>
        Record salary
      </button>
    )
  }
  return (
    <form
      className="os-card flex flex-wrap items-end gap-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        const r = await send('/api/books/salary', 'POST', {
          shareholder_id: holderId,
          date,
          gross: Number(gross),
          deductions: Number(deductions) || 0,
          employer_ni: Number(employerNi) || 0,
        })
        setBusy(false)
        if (!r.ok) return setError(r.error ?? 'Could not save')
        setOpen(false)
        setGross('')
        router.refresh()
      }}
    >
      <label className="text-sm">
        <span className="field-label block">Paid to</span>
        <select className="os-input" value={holderId} onChange={(e) => setHolderId(e.target.value)}>
          {payable.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">Pay date</span>
        <input type="date" className="os-input" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Gross (£)</span>
        <input className="os-input w-28 text-right" inputMode="decimal" value={gross} onChange={(e) => setGross(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Tax and employee NI</span>
        <input className="os-input w-28 text-right" inputMode="decimal" value={deductions} onChange={(e) => setDeductions(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Employer&apos;s NI</span>
        <input className="os-input w-28 text-right" inputMode="decimal" value={employerNi} onChange={(e) => setEmployerNi(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        Post
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
      <p className="w-full text-xs text-[color:var(--text-3)]">
        For salary not run through the Payroll tab: use the figures from your payroll. Net pay is owed to them on their loan account until it is paid out; explain the bank payment to that account.
      </p>
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
    </form>
  )
}

/** Delete a dividend entered in error, after a second click. */
export function DeleteDividendButton({ id }: { id: string }) {
  const router = useRouter()
  const [armed, setArmed] = useState(false)
  return (
    <button
      type="button"
      className={`btn btn-sm ${armed ? 'btn-primary' : 'btn-ghost'}`}
      onClick={async () => {
        if (!armed) return setArmed(true)
        await send(`/api/books/dividends/${id}`, 'DELETE')
        router.refresh()
      }}
    >
      {armed ? 'Confirm delete' : 'Delete'}
    </button>
  )
}
