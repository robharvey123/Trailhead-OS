'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { formatMoney } from '@/lib/money'
import { ADJUSTMENT_LABELS, ASSET_CLASSES, type AdjustmentKind } from '@/lib/books/year-end'

type Account = { code: string; name: string; type: string }

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  return { ok: res.ok, error: data.error }
}

function useAction() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const run = async (url: string, method: string, body: unknown, done: string): Promise<boolean> => {
    setBusy(true)
    const r = await send(url, method, body)
    setBusy(false)
    if (!r.ok) {
      toast.error(r.error ?? 'Something went wrong')
      return false
    }
    toast.success(done)
    router.refresh()
    return true
  }
  return { busy, run }
}

/** Add an asset to the register. */
export function AssetForm({ today }: { today: string }) {
  const { busy, run } = useAction()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState(today)
  const [cost, setCost] = useState('')
  const [residual, setResidual] = useState('0')
  const [assetCode, setAssetCode] = useState<string>(ASSET_CLASSES[1].assetCode)
  const [method, setMethod] = useState<'straight_line' | 'reducing_balance'>('straight_line')
  const [life, setLife] = useState(String(ASSET_CLASSES[1].lifeMonths))
  const [rate, setRate] = useState('25')

  if (!open) {
    return (
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
        Add an asset
      </button>
    )
  }
  return (
    <form
      className="grid grid-cols-1 gap-3 border-t border-[color:var(--border)] p-4 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={async (e) => {
        e.preventDefault()
        const ok = await run(
          '/api/books/fixed-assets',
          'POST',
          { name, purchase_date: date, cost: Number(cost), residual: Number(residual || 0), asset_code: assetCode, method, life_months: Number(life), rate_percent: Number(rate) },
          'Asset added.'
        )
        if (ok) {
          setOpen(false)
          setName('')
          setCost('')
        }
      }}
    >
      <label className="text-sm sm:col-span-2">
        <span className="field-label block">What it is</span>
        <input className="os-input w-full" value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Kind</span>
        <select
          className="os-select w-full px-3 py-2"
          value={assetCode}
          onChange={(e) => {
            setAssetCode(e.target.value)
            const cls = ASSET_CLASSES.find((c) => c.assetCode === e.target.value)
            if (cls) setLife(String(cls.lifeMonths))
          }}
        >
          {ASSET_CLASSES.map((c) => (
            <option key={c.assetCode} value={c.assetCode}>
              {c.assetCode} {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">Bought on</span>
        <input type="date" className="os-input w-full" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Cost (net of reclaimable VAT)</span>
        <input className="os-input w-full" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Worth at the end of its life</span>
        <input className="os-input w-full" inputMode="decimal" value={residual} onChange={(e) => setResidual(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Method</span>
        <select className="os-select w-full px-3 py-2" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
          <option value="straight_line">Straight line</option>
          <option value="reducing_balance">Reducing balance</option>
        </select>
      </label>
      {method === 'straight_line' ? (
        <label className="text-sm">
          <span className="field-label block">Life in months</span>
          <input className="os-input w-full" inputMode="numeric" value={life} onChange={(e) => setLife(e.target.value)} />
        </label>
      ) : (
        <label className="text-sm">
          <span className="field-label block">Rate a year, %</span>
          <input className="os-input w-full" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </label>
      )}
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Save asset
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <p className="text-xs text-[color:var(--text-3)]">Code the purchase itself (bank line, bill or expense) to the same asset account.</p>
      </div>
    </form>
  )
}

export function AssetActions({ id, disposedOn, today }: { id: string; disposedOn: string | null; today: string }) {
  const { busy, run } = useAction()
  const [disposing, setDisposing] = useState(false)
  const [date, setDate] = useState(today)
  if (disposedOn) {
    return (
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(`/api/books/fixed-assets/${id}`, 'PATCH', { disposed_on: null }, 'Disposal undone.')}>
        Undo disposal
      </button>
    )
  }
  if (disposing) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <input type="date" className="os-input" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Disposed on" />
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => run(`/api/books/fixed-assets/${id}`, 'PATCH', { disposed_on: date }, 'Disposed.')}>
          Save
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDisposing(false)}>
          Cancel
        </button>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDisposing(true)} title="Sold, scrapped or given away">
        Dispose
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy}
        onClick={() => window.confirm('Delete this asset from the register? Its depreciation comes out of the books.') && run(`/api/books/fixed-assets/${id}`, 'DELETE', undefined, 'Deleted.')}
      >
        Delete
      </button>
    </div>
  )
}

/** Add an accrual, prepayment, deferred or accrued income. */
export function AdjustmentForm({ accounts, defaultDate }: { accounts: Account[]; defaultDate: string }) {
  const { busy, run } = useAction()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<AdjustmentKind>('accrual')
  const [date, setDate] = useState(defaultDate)
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [reverse, setReverse] = useState(true)
  const want = kind === 'accrual' || kind === 'prepayment' ? 'expense' : 'income'
  const options = accounts.filter((a) => a.type === want)
  const [code, setCode] = useState('')
  const chosen = options.some((a) => a.code === code) ? code : options.find((a) => a.code === '6300' || a.code === '4000')?.code ?? options[0]?.code ?? ''

  if (!open) {
    return (
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
        Add an adjustment
      </button>
    )
  }
  return (
    <form
      className="grid grid-cols-1 gap-3 border-t border-[color:var(--border)] p-4 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={async (e) => {
        e.preventDefault()
        const ok = await run('/api/books/adjustments', 'POST', { kind, date, account_code: chosen, amount: Number(amount), description, reverse }, 'Adjustment added.')
        if (ok) {
          setOpen(false)
          setAmount('')
          setDescription('')
        }
      }}
    >
      <label className="text-sm sm:col-span-2">
        <span className="field-label block">Kind</span>
        <select className="os-select w-full px-3 py-2" value={kind} onChange={(e) => setKind(e.target.value as AdjustmentKind)}>
          {(Object.keys(ADJUSTMENT_LABELS) as AdjustmentKind[]).map((k) => (
            <option key={k} value={k}>
              {ADJUSTMENT_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        <span className="field-label block">Date (usually the year end)</span>
        <input type="date" className="os-input w-full" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Amount</span>
        <input className="os-input w-full" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      <label className="text-sm sm:col-span-2">
        <span className="field-label block">{want === 'expense' ? 'Cost account' : 'Income account'}</span>
        <select className="os-select w-full px-3 py-2" value={chosen} onChange={(e) => setCode(e.target.value)}>
          {options.map((a) => (
            <option key={a.code} value={a.code}>
              {a.code} {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm sm:col-span-2">
        <span className="field-label block">What it is for</span>
        <input className="os-input w-full" value={description} onChange={(e) => setDescription(e.target.value)} required placeholder="Accountancy fee for the year" />
      </label>
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} /> Reverse the next day
      </label>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Save
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function DeleteAdjustmentButton({ id }: { id: string }) {
  const { busy, run } = useAction()
  return (
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(`/api/books/adjustments/${id}`, 'DELETE', undefined, 'Deleted.')}>
      Delete
    </button>
  )
}

export function BookTaxButton({ date, amount }: { date: string; amount: number }) {
  const { busy, run } = useAction()
  if (amount === 0) return null
  return (
    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => run('/api/books/tax-provision', 'POST', { date }, 'Corporation tax booked.')}>
      {amount > 0 ? `Book ${formatMoney(amount)} corporation tax` : `Release ${formatMoney(-amount)} over-provided`}
    </button>
  )
}

export function LockDateControl({ lockDate, suggested }: { lockDate: string | null; suggested: string }) {
  const { busy, run } = useAction()
  const [date, setDate] = useState(lockDate ?? suggested)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" className="os-input" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Lock date" />
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={busy || !date || date === lockDate}
        onClick={() => run('/api/books/lock', 'PATCH', { lock_date: date }, `Locked up to ${date}.`)}
      >
        {lockDate ? 'Move lock' : 'Lock the books'}
      </button>
      {lockDate ? (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run('/api/books/lock', 'PATCH', { lock_date: null }, 'Unlocked.')}>
          Unlock
        </button>
      ) : null}
    </div>
  )
}
