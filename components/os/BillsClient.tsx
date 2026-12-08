'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'

type Account = { code: string; name: string }

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  return { ok: res.ok, error: data.error }
}

const plusDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Enter a supplier bill. */
export function BillForm({ costAccounts, today, vatRegistered }: { costAccounts: Account[]; today: string; vatRegistered: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [supplier, setSupplier] = useState('')
  const [reference, setReference] = useState('')
  const [description, setDescription] = useState('')
  const [issueDate, setIssueDate] = useState(today)
  const [terms, setTerms] = useState('30')
  const [dueDate, setDueDate] = useState(plusDays(today, 30))
  const [currency, setCurrency] = useState('GBP')
  const [fx, setFx] = useState('1')
  const [net, setNet] = useState('')
  const [vat, setVat] = useState('0')
  const [code, setCode] = useState(costAccounts.find((a) => a.code === '6900')?.code ?? costAccounts[0]?.code ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        Add a bill
      </button>
    )
  }

  const setTermsDays = (value: string) => {
    setTerms(value)
    if (value !== 'custom') setDueDate(plusDays(issueDate, Number(value)))
  }

  return (
    <form
      className="os-card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        const r = await send('/api/books/bills', 'POST', {
          supplier,
          reference,
          description,
          issue_date: issueDate,
          due_date: dueDate,
          currency,
          fx_rate_to_gbp: Number(fx),
          net: Number(net),
          vat: Number(vat || 0),
          ledger_account_code: code,
        })
        setBusy(false)
        if (!r.ok) return setError(r.error ?? 'Could not save')
        setOpen(false)
        setSupplier('')
        setReference('')
        setDescription('')
        setNet('')
        setVat('0')
        setError(null)
        router.refresh()
      }}
    >
      <label className="text-sm">
        <span className="field-label block">Supplier</span>
        <input className="os-input w-full" value={supplier} onChange={(e) => setSupplier(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Their invoice number</span>
        <input className="os-input w-full" value={reference} onChange={(e) => setReference(e.target.value)} />
      </label>
      <label className="text-sm sm:col-span-2">
        <span className="field-label block">What it is for</span>
        <input className="os-input w-full" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Bill date</span>
        <input
          type="date"
          className="os-input w-full"
          value={issueDate}
          onChange={(e) => {
            setIssueDate(e.target.value)
            if (terms !== 'custom' && e.target.value) setDueDate(plusDays(e.target.value, Number(terms)))
          }}
          required
        />
      </label>
      <label className="text-sm">
        <span className="field-label block">Terms</span>
        <select className="os-select w-full px-3 py-2" value={terms} onChange={(e) => setTermsDays(e.target.value)}>
          <option value="0">Due on receipt</option>
          <option value="7">7 days</option>
          <option value="14">14 days</option>
          <option value="30">30 days</option>
          <option value="60">60 days</option>
          <option value="custom">Pick a date</option>
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">Due date</span>
        <input
          type="date"
          className="os-input w-full"
          value={dueDate}
          onChange={(e) => {
            setDueDate(e.target.value)
            setTerms('custom')
          }}
          required
        />
      </label>
      <label className="text-sm">
        <span className="field-label block">Cost account</span>
        <select className="os-select w-full px-3 py-2" value={code} onChange={(e) => setCode(e.target.value)}>
          {costAccounts.map((a) => (
            <option key={a.code} value={a.code}>
              {a.code} {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">Currency</span>
        <select
          className="os-select w-full px-3 py-2"
          value={currency}
          onChange={(e) => {
            setCurrency(e.target.value)
            if (e.target.value === 'GBP') setFx('1')
          }}
        >
          {['GBP', 'EUR', 'USD', 'SEK', 'CHF'].map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      {currency !== 'GBP' ? (
        <label className="text-sm">
          <span className="field-label block">Pounds per {currency}</span>
          <input className="os-input w-full" inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} required />
        </label>
      ) : null}
      <label className="text-sm">
        <span className="field-label block">Net</span>
        <input className="os-input w-full" inputMode="decimal" value={net} onChange={(e) => setNet(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">VAT{vatRegistered ? '' : ' (part of the cost: not VAT registered)'}</span>
        <input className="os-input w-full" inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} />
      </label>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Save bill
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
        {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
      </div>
    </form>
  )
}

/** Paid personally, void, delete, and their undo. */
export function BillActions({
  id,
  status,
  paidPersonally,
  hasBankPayment,
  loanAccounts,
  today,
}: {
  id: string
  status: string
  paidPersonally: boolean
  hasBankPayment: boolean
  loanAccounts: Account[]
  today: string
}) {
  const router = useRouter()
  const [paying, setPaying] = useState(false)
  const [date, setDate] = useState(today)
  const [loan, setLoan] = useState(loanAccounts[0]?.code ?? '2500')
  const [busy, setBusy] = useState(false)

  const run = async (method: string, body?: unknown, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(true)
    const r = await send(`/api/books/bills/${id}`, method, body)
    setBusy(false)
    if (!r.ok) {
      toast.error(r.error ?? 'Something went wrong')
      return
    }
    setPaying(false)
    router.refresh()
  }

  if (status === 'void') {
    return (
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run('PATCH', { action: 'unvoid' })}>
        Restore
      </button>
    )
  }
  if (paidPersonally) {
    return (
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run('PATCH', { action: 'unpay' })}>
        Undo payment
      </button>
    )
  }
  if (paying) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" className="os-input" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date paid" />
        <select className="os-select px-3 py-2 text-sm" value={loan} onChange={(e) => setLoan(e.target.value)} aria-label="Who paid">
          {loanAccounts.map((a) => (
            <option key={a.code} value={a.code}>
              {a.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => run('PATCH', { action: 'paid_personally', date, loan_code: loan })}>
          Save
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPaying(false)}>
          Cancel
        </button>
      </div>
    )
  }
  if (status === 'paid') return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!hasBankPayment ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPaying(true)} title="A director paid it from their own money">
          Paid personally
        </button>
      ) : null}
      {!hasBankPayment ? (
        <>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run('PATCH', { action: 'void' }, 'Void this bill? It stays on file but leaves the books.')}>
            Void
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run('DELETE', undefined, 'Delete this bill for good?')}>
            Delete
          </button>
        </>
      ) : null}
    </div>
  )
}
