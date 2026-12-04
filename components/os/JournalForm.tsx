'use client'

import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import { journalTotals, parseTrialBalance } from '@/lib/books/journals'
import type { LedgerAccount } from '@/lib/books/ledger'
import { formatMoney } from '@/lib/money'

interface Line {
  accountCode: string
  debit: string
  credit: string
  description: string
}

const blank = (): Line => ({ accountCode: '', debit: '', credit: '', description: '' })

/**
 * A journal: lines of debits and credits that must balance. In opening
 * balances mode, a trial balance exported from FreeAgent can be pasted in to
 * fill the lines. Income and cost lines in it are rolled into retained
 * earnings, because the books start a new year from them.
 */
export default function JournalForm({
  accounts,
  defaultDate,
  hasOpening,
}: {
  accounts: LedgerAccount[]
  defaultDate: string
  hasOpening: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState<null | 'manual' | 'opening'>(null)
  const [date, setDate] = useState(defaultDate)
  const [description, setDescription] = useState('')
  const [reference, setReference] = useState('')
  const [lines, setLines] = useState<Line[]>([blank(), blank()])
  const [paste, setPaste] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const live = useMemo(() => accounts.filter((a) => !a.archived), [accounts])
  const byCode = useMemo(() => new Map(accounts.map((a) => [a.code, a])), [accounts])
  const totals = journalTotals(lines.map((l) => ({ debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })))
  const ready = totals.debits > 0 && totals.difference === 0 && lines.every((l) => (!l.debit && !l.credit) || l.accountCode)

  function start(kind: 'manual' | 'opening') {
    setOpen(kind)
    setDescription(kind === 'opening' ? 'Opening balances' : '')
    setLines([blank(), blank()])
    setError(null)
    setNotice(null)
  }

  function update(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  }

  function fillFromPaste() {
    const { rows, error: parseError } = parseTrialBalance(paste, accounts)
    if (parseError) {
      setError(parseError)
      return
    }
    // Income and costs close into retained earnings at the year end.
    const merged = new Map<string, number>()
    const unmatched: Line[] = []
    let rolled = 0
    for (const r of rows) {
      const account = r.accountCode ? byCode.get(r.accountCode) : undefined
      if (!account) {
        unmatched.push({ accountCode: '', debit: r.balance > 0 ? String(r.balance) : '', credit: r.balance < 0 ? String(-r.balance) : '', description: r.label })
        continue
      }
      const code = account.type === 'income' || account.type === 'expense' ? '3100' : account.code
      if (code === '3100' && account.code !== '3100') rolled += 1
      merged.set(code, (merged.get(code) ?? 0) + r.balance)
    }
    const filled: Line[] = [...merged.entries()]
      .filter(([, v]) => Math.abs(v) >= 0.005)
      .map(([code, v]) => {
        const amount = Math.round(Math.abs(v) * 100) / 100
        return { accountCode: code, debit: v > 0 ? String(amount) : '', credit: v < 0 ? String(amount) : '', description: '' }
      })
    setLines([...filled, ...unmatched])
    setError(null)
    setNotice(
      `${rows.length} rows read. ${rolled > 0 ? `${rolled} income and cost rows rolled into retained earnings. ` : ''}${
        unmatched.length > 0 ? `${unmatched.length} need an account picked.` : 'Check the accounts, then save.'
      }`
    )
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/books/journals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          kind: open,
          description,
          reference,
          lines: lines.map((l) => ({ accountCode: l.accountCode, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, description: l.description })),
        }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error || 'Could not save')
      }
      setOpen(null)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <div className="flex flex-wrap gap-2">
        {hasOpening ? null : (
          <button type="button" className="btn btn-primary" onClick={() => start('opening')}>
            Enter opening balances
          </button>
        )}
        <button type="button" className={`btn ${hasOpening ? 'btn-primary' : 'btn-ghost'}`} onClick={() => start('manual')}>
          New journal
        </button>
      </div>
    )
  }

  return (
    <div className="os-card space-y-4 p-5">
      <h2 className="text-base font-semibold text-[color:var(--text)]">{open === 'opening' ? 'Opening balances' : 'New journal'}</h2>
      {open === 'opening' ? (
        <div className="space-y-2 text-sm text-[color:var(--text-2)]">
          <p>
            Date these the first day the books in Trailhead OS cover, and set the same date as Books start on the Accounts page: invoices, expenses and bank lines
            before it are then left out, so nothing is counted twice. In FreeAgent, open the trial balance for the day before, export it as CSV and paste it below.
          </p>
          <textarea
            className="os-input h-32 w-full font-mono text-xs"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={'Code,Account,Debit,Credit\n750,Tide Business Account,1500.00,\n907,Director’s Loan Account,,400.00'}
          />
          <button type="button" className="btn btn-ghost btn-sm" onClick={fillFromPaste} disabled={!paste.trim()}>
            Fill lines from trial balance
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <label className="text-sm">
          <span className="field-label block">Date</span>
          <input type="date" className="os-input" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="min-w-[16rem] flex-1 text-sm">
          <span className="field-label block">Description</span>
          <input className="os-input w-full" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="field-label block">Reference</span>
          <input className="os-input w-36" value={reference} onChange={(e) => setReference(e.target.value)} />
        </label>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[color:var(--text-3)]">
              <th className="py-1.5 pr-2 font-medium">Account</th>
              <th className="py-1.5 pr-2 font-medium">Note</th>
              <th className="py-1.5 pr-2 text-right font-medium">Debit</th>
              <th className="py-1.5 pr-2 text-right font-medium">Credit</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="py-1 pr-2">
                  <select
                    className={`os-input w-full min-w-[14rem] ${!l.accountCode && (l.debit || l.credit) ? 'border-[var(--amber-strong)]' : ''}`}
                    value={l.accountCode}
                    onChange={(e) => update(i, { accountCode: e.target.value })}
                  >
                    <option value="">Pick an account</option>
                    {live.map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.code} {a.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1 pr-2">
                  <input className="os-input w-full" value={l.description} onChange={(e) => update(i, { description: e.target.value })} />
                </td>
                <td className="py-1 pr-2">
                  <input className="os-input w-28 text-right" inputMode="decimal" value={l.debit} onChange={(e) => update(i, { debit: e.target.value, credit: '' })} />
                </td>
                <td className="py-1 pr-2">
                  <input className="os-input w-28 text-right" inputMode="decimal" value={l.credit} onChange={(e) => update(i, { credit: e.target.value, debit: '' })} />
                </td>
                <td className="py-1">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Remove line">
                    ×
                  </button>
                </td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className="py-2">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLines((ls) => [...ls, blank()])}>
                  Add line
                </button>
              </td>
              <td className="py-2 text-right">Total</td>
              <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(totals.debits)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(totals.credits)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>

      {totals.difference !== 0 ? <p className="text-sm text-[var(--amber-strong)]">Out by {formatMoney(Math.abs(totals.difference))}.</p> : null}
      {notice ? <p className="text-sm text-[color:var(--text-2)]">{notice}</p> : null}
      {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}

      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" onClick={save} disabled={!ready || busy || !description.trim()}>
          {busy ? 'Saving' : 'Post journal'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(null)}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/** Delete a journal, after a second click. */
export function DeleteJournalButton({ id }: { id: string }) {
  const router = useRouter()
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={`btn btn-sm ${armed ? 'btn-primary' : 'btn-ghost'}`}
      disabled={busy}
      onClick={async () => {
        if (!armed) {
          setArmed(true)
          return
        }
        setBusy(true)
        await fetch(`/api/books/journals/${id}`, { method: 'DELETE' })
        setBusy(false)
        setArmed(false)
        router.refresh()
      }}
    >
      {armed ? 'Confirm delete' : 'Delete'}
    </button>
  )
}
