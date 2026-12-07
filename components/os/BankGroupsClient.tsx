'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { VAT_CODES, VAT_CODE_LABELS, type VatCode } from '@/lib/books/books'
import { groupTransactions, type TxGroup } from '@/lib/bank/groups'
import type { BankRule } from '@/lib/bank/bulk'
import { formatCurrencyWithCode } from '@/lib/format'
import { expenseAccountLabel, resolveExpenseAccount, type ExpenseAccountOption } from '@/lib/books/expense-accounts'
import ExpenseAccountSelect from '@/components/os/ExpenseAccountSelect'
import type { BankTransaction } from '@/lib/types'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/London' })
const day = (iso: string) => dateFmt.format(new Date(iso))

function ruleSummary(rule: BankRule, accounts: ExpenseAccountOption[]): string {
  if (rule.action === 'ignore') return 'Dismiss'
  if (rule.action === 'explain') return `Explain to account ${rule.ledger_account_code ?? ''}`.trim()
  const code = rule.ledger_account_code ?? resolveExpenseAccount(rule.category)
  const parts = [code ? `${code} ${expenseAccountLabel(code, accounts)}` : 'Expense']
  if (rule.vat_code) parts.push(VAT_CODE_LABELS[rule.vat_code])
  if (rule.billable) parts.push('billable')
  return parts.join(', ')
}

/** The "To review" lines grouped by merchant, with tick boxes and one action for everything ticked. */
export default function BankGroupsClient({
  transactions,
  rules,
  explainAccounts = [],
  expenseAccounts = [],
}: {
  transactions: BankTransaction[]
  rules: BankRule[]
  /** Ledger accounts a line can be explained to. Empty until the ledger migration is run. */
  explainAccounts?: Array<{ code: string; name: string }>
  /** Accounts a cost can be coded to. */
  expenseAccounts?: ExpenseAccountOption[]
}) {
  const router = useRouter()
  const [direction, setDirection] = useState<'out' | 'in'>('out')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [accountCode, setAccountCode] = useState('')
  const [vatCode, setVatCode] = useState<VatCode | ''>('')
  const [billable, setBillable] = useState(false)
  const [saveRule, setSaveRule] = useState(false)
  const [explainCode, setExplainCode] = useState('')
  const [busy, setBusy] = useState(false)

  const groups = useMemo(() => groupTransactions(transactions), [transactions])
  const counts = useMemo(
    () => ({ out: transactions.filter((t) => t.direction === 'out').length, in: transactions.filter((t) => t.direction === 'in').length }),
    [transactions]
  )
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return groups.filter((g) => g.direction === direction && (!q || g.label.toLowerCase().includes(q) || g.key.includes(q)))
  }, [groups, direction, search])

  const selectedLines = useMemo(() => transactions.filter((t) => selected.has(t.id)), [transactions, selected])
  // A rule is only offered for groups ticked in full: a part-ticked group says "not all of these".
  const fullGroups = useMemo(() => visible.filter((g) => g.lines.every((l) => selected.has(l.id))), [visible, selected])
  const selectedTotals = useMemo(() => {
    const by = new Map<string, number>()
    for (const t of selectedLines) by.set(t.currency, (by.get(t.currency) ?? 0) + t.amount)
    return [...by.entries()].map(([currency, total]) => formatCurrencyWithCode(Math.round(total * 100) / 100, currency)).join(' + ')
  }, [selectedLines])

  function toggleGroup(group: TxGroup<BankTransaction>) {
    setSelected((prev) => {
      const next = new Set(prev)
      const all = group.lines.every((l) => next.has(l.id))
      for (const l of group.lines) {
        if (all) next.delete(l.id)
        else next.add(l.id)
      }
      return next
    })
  }

  function toggleLine(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    const ids = visible.flatMap((g) => g.lines.map((l) => l.id))
    setSelected((prev) => (ids.every((id) => prev.has(id)) ? new Set() : new Set(ids)))
  }

  function switchDirection(next: 'out' | 'in') {
    setDirection(next)
    setSelected(new Set())
  }

  async function run(action: 'expense' | 'ignore' | 'explain') {
    if (selectedLines.length === 0) return
    if (action === 'expense' && !accountCode) {
      toast.error('Choose an account first.')
      return
    }
    if (action === 'explain' && !explainCode) {
      toast.error('Choose an account first.')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/bank/transactions/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: selectedLines.map((l) => l.id),
          action,
          ledger_account_code: action === 'expense' ? accountCode : action === 'explain' ? explainCode : undefined,
          vat_code: vatCode || undefined,
          billable,
          rules: saveRule ? fullGroups.map((g) => ({ key: g.key, direction: g.direction })) : [],
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; done?: number; skipped?: number; rulesSaved?: number; ruleError?: string | null }
      if (!res.ok) {
        toast.error(data.error ?? 'Something went wrong')
        return
      }
      const done = data.done ?? 0
      toast.success(
        `${done} line${done === 1 ? '' : 's'} ${
          action === 'expense' ? `added to ${accountCode} ${expenseAccountLabel(accountCode, expenseAccounts)}` : action === 'explain' ? `explained to ${explainCode}` : 'dismissed'
        }${
          data.rulesSaved ? `, ${data.rulesSaved} rule${data.rulesSaved === 1 ? '' : 's'} saved` : ''
        }.`
      )
      if (data.skipped) toast.message(`${data.skipped} skipped because they were already reviewed.`)
      if (data.ruleError) toast.error(data.ruleError)
      setSelected(new Set())
      setSaveRule(false)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function removeRule(id: string) {
    const res = await fetch(`/api/bank/rules?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!res.ok) toast.error('The rule could not be removed.')
    else {
      toast.success('Rule removed.')
      router.refresh()
    }
  }

  const allTicked = visible.length > 0 && visible.every((g) => g.lines.every((l) => selected.has(l.id)))

  return (
    <div className="space-y-6">
      <div className="os-card p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            {(['out', 'in'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => switchDirection(d)}
                className={`rounded-pill border px-4 py-2 text-sm transition ${
                  direction === d
                    ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                    : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'
                }`}
              >
                {d === 'out' ? 'Money out' : 'Money in'} ({counts[d]})
              </button>
            ))}
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search merchants"
            className="os-input w-full px-3 py-2 text-sm sm:w-64"
            aria-label="Search merchants"
          />
        </div>

        {visible.length === 0 ? (
          <div className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-10 text-center text-sm text-[color:var(--text-3)]">
            Nothing to review here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left">
                <tr>
                  <th className="pb-3 pr-3">
                    <input type="checkbox" checked={allTicked} onChange={toggleAll} aria-label="Select all" />
                  </th>
                  <th className="os-label pb-3">Merchant or reference</th>
                  <th className="os-label pb-3 text-right">Lines</th>
                  <th className="os-label pb-3 text-right">Total</th>
                  <th className="os-label pb-3">Dates</th>
                  <th className="os-label pb-3">Suggested</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((group) => {
                  const ticked = group.lines.filter((l) => selected.has(l.id)).length
                  const open = expanded.has(group.id)
                  return (
                    <GroupRows
                      key={group.id}
                      group={group}
                      accounts={expenseAccounts}
                      ticked={ticked}
                      open={open}
                      selected={selected}
                      onToggleGroup={() => toggleGroup(group)}
                      onToggleLine={toggleLine}
                      onExpand={() =>
                        setExpanded((prev) => {
                          const next = new Set(prev)
                          if (next.has(group.id)) next.delete(group.id)
                          else next.add(group.id)
                          return next
                        })
                      }
                    />
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedLines.length > 0 ? (
        <div className="os-card sticky bottom-4 z-10 flex flex-wrap items-center gap-3 border border-[color:var(--accent)] p-4 shadow-lg">
          <p className="text-sm font-medium text-[color:var(--text)]">
            {selectedLines.length} line{selectedLines.length === 1 ? '' : 's'} selected, {selectedTotals}
          </p>
          {direction === 'out' ? (
            <>
              <ExpenseAccountSelect
                options={expenseAccounts}
                value={accountCode}
                onChange={setAccountCode}
                placeholder="Account"
                className="os-select px-3 py-2 text-sm"
              />
              <select value={vatCode} onChange={(e) => setVatCode(e.target.value as VatCode | '')} className="os-select px-3 py-2 text-sm" aria-label="VAT treatment">
                <option value="">VAT: not set</option>
                {VAT_CODES.map((c) => (
                  <option key={c} value={c}>
                    {VAT_CODE_LABELS[c]}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-xs text-[color:var(--text-2)]">
                <input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} />
                Billable
              </label>
            </>
          ) : null}
          <label
            className="flex items-center gap-1.5 text-xs text-[color:var(--text-2)]"
            title="Future lines from the fully ticked merchants are coded the same way as soon as they arrive."
          >
            <input type="checkbox" checked={saveRule} disabled={fullGroups.length === 0} onChange={(e) => setSaveRule(e.target.checked)} />
            Always do this for {fullGroups.length === 1 ? fullGroups[0].label : `these ${fullGroups.length} merchants`}
          </label>
          <div className="ml-auto flex flex-wrap gap-2">
            {direction === 'out' ? (
              <button type="button" disabled={busy} onClick={() => run('expense')} className="btn btn-primary">
                {busy ? 'Working...' : `Add ${selectedLines.length} as expenses`}
              </button>
            ) : null}
            {explainAccounts.length > 0 ? (
              <span className="flex flex-wrap items-center gap-2">
                <select value={explainCode} onChange={(e) => setExplainCode(e.target.value)} className="os-select px-3 py-2 text-sm" aria-label="Account">
                  <option value="">Explain to account</option>
                  {explainAccounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </select>
                <button type="button" disabled={busy || !explainCode} onClick={() => run('explain')} className="btn btn-ghost">
                  Explain {selectedLines.length}
                </button>
              </span>
            ) : null}
            <button type="button" disabled={busy} onClick={() => run('ignore')} className="btn btn-ghost">
              Dismiss {selectedLines.length}
            </button>
            <button type="button" disabled={busy} onClick={() => setSelected(new Set())} className="btn btn-ghost">
              Clear
            </button>
          </div>
        </div>
      ) : null}

      {rules.length > 0 ? (
        <div className="os-card p-6">
          <p className="os-section-title mb-1">Saved rules</p>
          <p className="mb-4 text-sm text-[color:var(--text-2)]">New lines that match are coded on every sync and import. Removing a rule leaves lines it already coded as they are.</p>
          <ul className="divide-y divide-[color:var(--border)] text-sm">
            {rules.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="text-[color:var(--text)]">
                  <span className="font-medium">{rule.match_key}</span>
                  <span className="text-[color:var(--text-3)]"> ({rule.direction === 'out' ? 'money out' : 'money in'})</span>
                </span>
                <span className="flex items-center gap-3 text-[color:var(--text-2)]">
                  {ruleSummary(rule, expenseAccounts)}
                  <button type="button" onClick={() => removeRule(rule.id)} className="btn btn-ghost">
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function GroupRows({
  group,
  accounts,
  ticked,
  open,
  selected,
  onToggleGroup,
  onToggleLine,
  onExpand,
}: {
  group: TxGroup<BankTransaction>
  accounts: ExpenseAccountOption[]
  ticked: number
  open: boolean
  selected: Set<string>
  onToggleGroup: () => void
  onToggleLine: (id: string) => void
  onExpand: () => void
}) {
  const sign = group.direction === 'in' ? '+' : '-'
  return (
    <>
      <tr className="border-t border-[color:var(--border)]">
        <td className="py-3 pr-3">
          <input
            type="checkbox"
            checked={ticked === group.count}
            ref={(el) => {
              if (el) el.indeterminate = ticked > 0 && ticked < group.count
            }}
            onChange={onToggleGroup}
            aria-label={`Select ${group.label}`}
          />
        </td>
        <td className="py-3 pr-4">
          <button type="button" onClick={onExpand} className="text-left font-medium text-[color:var(--text)] hover:text-[color:var(--accent-strong)]" aria-expanded={open}>
            {group.label}
            <span className="ml-2 text-xs font-normal text-[color:var(--text-3)]">{open ? 'Hide lines' : 'Show lines'}</span>
          </button>
        </td>
        <td className="py-3 pr-4 text-right text-[color:var(--text-2)]">{group.count}</td>
        <td className={`whitespace-nowrap py-3 pr-4 text-right font-medium ${group.direction === 'in' ? 'text-[var(--emerald-strong)]' : 'text-[color:var(--text)]'}`}>
          {sign}
          {formatCurrencyWithCode(group.total, group.currency)}
        </td>
        <td className="whitespace-nowrap py-3 pr-4 text-[color:var(--text-2)]">{group.from === group.to ? day(group.from) : `${day(group.from)} to ${day(group.to)}`}</td>
        <td className="py-3 text-[color:var(--text-2)]">{group.suggested ? `${group.suggested} ${expenseAccountLabel(group.suggested, accounts)}` : ''}</td>
      </tr>
      {open
        ? group.lines.map((line) => (
            <tr key={line.id} className="bg-[var(--surface-2,transparent)] text-xs text-[color:var(--text-2)]">
              <td className="py-2 pr-3">
                <input type="checkbox" checked={selected.has(line.id)} onChange={() => onToggleLine(line.id)} aria-label="Select line" />
              </td>
              <td className="py-2 pr-4" colSpan={2}>
                {day(line.completed_at ?? line.occurred_at)} · {line.description ?? line.merchant_name ?? line.reference ?? ''}
                {line.provider && line.provider !== 'revolut' ? ` · ${line.provider.charAt(0).toUpperCase()}${line.provider.slice(1)}` : ''}
              </td>
              <td className="whitespace-nowrap py-2 pr-4 text-right">
                {sign}
                {formatCurrencyWithCode(line.amount, line.currency)}
              </td>
              <td colSpan={2} />
            </tr>
          ))
        : null}
    </>
  )
}
