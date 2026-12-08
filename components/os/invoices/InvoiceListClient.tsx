'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import PageHeader from '@/components/ui/PageHeader'
import RecordEmailDialog from '@/components/os/RecordEmailDialog'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import { formatMoney } from '@/lib/money'
import { reminderCopy } from '@/lib/invoices/schedule'
import { STAGE_PILL } from './stage'
import type { CurrencyAmounts, InvoiceKpis, InvoiceRow, ListStage } from '@/lib/invoices/list'

type Tab = 'all' | ListStage

const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Drafts' },
  { value: 'awaiting', label: 'Awaiting payment' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
  { value: 'cancelled', label: 'Cancelled' },
]

function Amounts({ amounts, tone = 'text-[color:var(--text)]' }: { amounts: CurrencyAmounts; tone?: string }) {
  if (amounts.length === 0) return <span className={`text-2xl font-semibold tabular-nums ${tone}`}>£0.00</span>
  const [first, ...rest] = amounts
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className={`text-2xl font-semibold tabular-nums tracking-tight ${tone}`}>{formatMoney(first.amount, first.currency)}</span>
      {rest.map((a) => (
        <span key={a.currency} className={`text-sm font-semibold tabular-nums ${tone}`}>
          + {formatMoney(a.amount, a.currency)}
        </span>
      ))}
    </span>
  )
}

function Kpi({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="os-card px-5 py-4">
      <p className="text-xs font-medium text-[color:var(--text-3)]">{label}</p>
      <div className="mt-1.5">{children}</div>
      {sub ? <p className="mt-1 text-xs text-[color:var(--text-3)]">{sub}</p> : null}
    </div>
  )
}

export default function InvoiceListClient({
  rows,
  kpis,
  links,
  accounts,
  initialTab,
  initialAccount,
  initialQuery,
}: {
  rows: InvoiceRow[]
  kpis: InvoiceKpis
  links: Record<string, string>
  accounts: Array<{ id: string; name: string }>
  initialTab: string
  initialAccount: string
  initialQuery: string
}) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>(initialTab as Tab)
  const [account, setAccount] = useState(initialAccount)
  const [query, setQuery] = useState(initialQuery)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<string | null>(null)
  const [cancelRow, setCancelRow] = useState<InvoiceRow | null>(null)
  const [busy, setBusy] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  // Keep the URL in step so a filtered view can be bookmarked or shared.
  useEffect(() => {
    const p = new URLSearchParams()
    if (tab !== 'all') p.set('status', tab)
    if (account) p.set('account', account)
    if (query.trim()) p.set('q', query.trim())
    const qs = p.toString()
    window.history.replaceState(null, '', qs ? `/invoicing?${qs}` : '/invoicing')
  }, [tab, account, query])

  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menu])

  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (account && r.accountId !== account) return false
      if (!q) return true
      return [r.number, r.client ?? '', r.clientSub ?? '', r.total.toFixed(2), String(r.total)].some((v) => v.toLowerCase().includes(q))
    })
  }, [rows, account, query])

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, draft: 0, awaiting: 0, overdue: 0, paid: 0, cancelled: 0 }
    for (const r of scoped) {
      c[r.stage] += 1
      if (r.stage !== 'cancelled') c.all += 1
    }
    return c
  }, [scoped])

  const visible = useMemo(() => {
    const list = scoped.filter((r) => (tab === 'all' ? r.stage !== 'cancelled' : r.stage === tab))
    // Money owed first: overdue (oldest first), then awaiting (soonest due), then the rest newest first.
    const rank: Record<ListStage, number> = { overdue: 0, awaiting: 1, draft: 2, paid: 3, cancelled: 4 }
    return [...list].sort((a, b) => {
      if (rank[a.stage] !== rank[b.stage]) return rank[a.stage] - rank[b.stage]
      if (a.stage === 'overdue' || a.stage === 'awaiting') return (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')
      return b.sortKey.localeCompare(a.sortKey)
    })
  }, [scoped, tab])

  const selectedRows = visible.filter((r) => selected.has(r.id))
  const remindable = selectedRows.filter((r) => r.stage === 'awaiting' || r.stage === 'overdue')
  const allChecked = visible.length > 0 && visible.every((r) => selected.has(r.id))

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function copyLink(row: InvoiceRow) {
    setMenu(null)
    let url = links[row.id]
    if (!url) {
      const res = await fetch(`/api/invoices/${row.id}/sharing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'link' }),
      })
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
      if (!res.ok || !data.url) {
        toast.error(data.error ?? 'Could not create the link')
        return
      }
      url = data.url
      router.refresh()
    }
    try {
      await navigator.clipboard.writeText(url)
      toast.success(row.stage === 'draft' ? 'Pay link copied. The invoice is now marked as sent.' : 'Pay link copied')
    } catch {
      toast.error('Could not copy the link')
    }
  }

  async function cancelInvoice(row: InvoiceRow) {
    setBusy(true)
    try {
      const res = await fetch(`/api/invoices/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        toast.error(data.error ?? 'Could not cancel')
        return
      }
      toast.success(`${row.number} cancelled`)
      router.refresh()
    } finally {
      setBusy(false)
      setCancelRow(null)
    }
  }

  async function bulkRemind() {
    setBusy(true)
    try {
      const res = await fetch('/api/invoices/remind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: remindable.map((r) => r.id) }),
      })
      const data = (await res.json().catch(() => ({}))) as { sent?: string[]; skipped?: Array<{ number: string; reason: string }>; error?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Reminders failed')
        return
      }
      if (data.sent?.length) toast.success(`Reminders sent: ${data.sent.join(', ')}`)
      for (const s of data.skipped ?? []) toast.warning(`${s.number} skipped: ${s.reason}`)
      setSelected(new Set())
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  function bulkPdfs() {
    // Staggered so the browser treats each as its own download.
    selectedRows.forEach((r, i) => {
      window.setTimeout(() => {
        const a = document.createElement('a')
        a.href = `/api/invoices/${r.id}/pdf`
        a.download = `${r.number}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
      }, i * 400)
    })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Invoices"
        actions={
          <Link href="/invoicing/new" className="btn btn-primary">
            New invoice
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Outstanding"
          sub={
            kpis.outstandingCount === 0
              ? 'Nothing waiting to be paid'
              : `${kpis.outstanding.length > 1 ? `About ${formatMoney(kpis.outstandingGbp, 'GBP')} at invoice rates · ` : ''}${kpis.outstandingCount} invoice${kpis.outstandingCount === 1 ? '' : 's'}`
          }
        >
          <Amounts amounts={kpis.outstanding} />
        </Kpi>
        <Kpi
          label="Overdue"
          sub={kpis.overdueCount === 0 ? 'Nothing overdue' : `${kpis.overdueCount} invoice${kpis.overdueCount === 1 ? '' : 's'} · oldest ${kpis.oldestOverdueDays} days late`}
        >
          <Amounts amounts={kpis.overdue} tone={kpis.overdueCount > 0 ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--text)]'} />
        </Kpi>
        <Kpi label="Paid in the last 90 days" sub={`${kpis.paid90Count} invoice${kpis.paid90Count === 1 ? '' : 's'}`}>
          <Amounts amounts={kpis.paid90} tone="text-[color:var(--emerald-strong)]" />
        </Kpi>
        <Kpi label="Average time to pay" sub={kpis.avgSample ? `From issue, last ${kpis.avgSample} paid` : 'No paid invoices yet'}>
          <span className="text-2xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]">
            {kpis.avgDaysToPay === null ? '-' : `${kpis.avgDaysToPay} day${kpis.avgDaysToPay === 1 ? '' : 's'}`}
          </span>
        </Kpi>
      </div>

      <div className="os-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--border)] px-4 pt-2">
          <nav className="-mb-px flex flex-1 gap-1 overflow-x-auto" aria-label="Invoice status">
            {TABS.map((t) => {
              const active = tab === t.value
              const n = counts[t.value]
              if (t.value === 'cancelled' && n === 0 && !active) return null
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => {
                    setTab(t.value)
                    setSelected(new Set())
                  }}
                  className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition ${
                    active ? 'border-[color:var(--text)] text-[color:var(--text)]' : 'border-transparent text-[color:var(--text-3)] hover:text-[color:var(--text)]'
                  }`}
                >
                  {t.label}
                  <span
                    className={`rounded-pill px-2 py-0.5 text-[11px] tabular-nums ${
                      t.value === 'overdue' && n > 0 ? 'bg-[var(--red-dim)] text-[color:var(--red-strong)]' : 'bg-[var(--surface-2)] text-[color:var(--text-2)]'
                    }`}
                  >
                    {n}
                  </span>
                </button>
              )
            })}
          </nav>
          <div className="flex w-full items-center gap-2 pb-2 sm:w-auto">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search client, number or amount"
              className="os-input w-full px-3 py-2 text-sm sm:w-64"
              aria-label="Search invoices"
            />
            {accounts.length > 1 ? (
              <select value={account} onChange={(e) => setAccount(e.target.value)} className="os-select max-w-[12rem] text-sm" aria-label="Filter by client">
                <option value="">All clients</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        </div>

        {selectedRows.length > 0 ? (
          <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--border)] bg-[var(--accent-dim)] px-4 py-2.5 text-sm">
            <span className="font-medium text-[color:var(--text)]">{selectedRows.length} selected</span>
            <button type="button" onClick={() => void bulkRemind()} disabled={busy || remindable.length === 0} className="btn btn-ghost btn-sm">
              {busy ? 'Sending...' : `Send reminder${remindable.length === 1 ? '' : 's'}${remindable.length !== selectedRows.length ? ` (${remindable.length})` : ''}`}
            </button>
            <button type="button" onClick={bulkPdfs} className="btn btn-ghost btn-sm">
              Download PDFs
            </button>
            <button type="button" onClick={() => setSelected(new Set())} className="ml-auto text-xs text-[color:var(--text-2)] underline underline-offset-2">
              Clear
            </button>
          </div>
        ) : null}

        {visible.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-[color:var(--text)]">
              {query || account ? 'No invoices match.' : tab === 'overdue' ? 'Nothing overdue. Nice.' : tab === 'draft' ? 'No drafts.' : 'No invoices here yet.'}
            </p>
            {!query && !account && tab === 'all' ? (
              <Link href="/invoicing/new" className="btn btn-primary mt-4 inline-flex">
                Create your first invoice
              </Link>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-[color:var(--border)] bg-[var(--surface-2)] text-left">
                  <th className="w-10 py-3 pl-4">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allChecked}
                      onChange={() => setSelected(allChecked ? new Set() : new Set(visible.map((r) => r.id)))}
                    />
                  </th>
                  <th className="os-label px-3 py-3">Client</th>
                  <th className="os-label hidden px-3 py-3 md:table-cell">Number</th>
                  <th className="os-label px-3 py-3 text-right">Amount</th>
                  <th className="os-label px-3 py-3">Due</th>
                  <th className="os-label px-3 py-3">Status</th>
                  <th className="os-label hidden px-3 py-3 lg:table-cell">Last activity</th>
                  <th className="w-32 py-3 pr-4" />
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const href = `/invoicing/${row.id}`
                  const manual = reminderCopy('manual', { invoice_number: row.number, due_date: row.dueDate }, formatMoney(row.balance, row.currency))
                  return (
                    <tr
                      key={row.id}
                      className={`group border-b border-[color:var(--border)] last:border-b-0 hover:bg-[var(--surface-2)] ${selected.has(row.id) ? 'bg-[var(--accent-dim)]/40' : ''}`}
                    >
                      <td className="py-3.5 pl-4 align-middle">
                        <input type="checkbox" aria-label={`Select ${row.number}`} checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
                      </td>
                      <td className="px-3 py-3.5">
                        <Link href={href} className="block">
                          {row.client ? (
                            <span className="font-semibold text-[color:var(--text)] group-hover:underline">{row.client}</span>
                          ) : (
                            <span className="font-semibold text-[color:var(--amber-strong)]">No client set</span>
                          )}
                          <span className="block text-xs text-[color:var(--text-3)]">
                            <span className="md:hidden">{row.number} · </span>
                            {row.client ? row.clientSub ?? row.issueLabel : 'Add a client before sending'}
                          </span>
                        </Link>
                      </td>
                      <td className="hidden px-3 py-3.5 font-mono text-[13px] text-[color:var(--text-2)] md:table-cell">
                        <Link href={href}>{row.number}</Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums">
                        <span className="font-semibold text-[color:var(--text)]">{formatMoney(row.stage === 'paid' || row.stage === 'cancelled' ? row.total : row.balance, row.currency)}</span>
                        {row.paid > 0 && row.stage !== 'paid' ? (
                          <span className="block text-xs text-[color:var(--text-3)]">of {formatMoney(row.total, row.currency)}</span>
                        ) : row.gbpEquivalent !== null && row.stage !== 'cancelled' ? (
                          <span className="block text-xs text-[color:var(--text-3)]">≈ {formatMoney(row.gbpEquivalent, 'GBP')}</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5">
                        <span className="text-[color:var(--text)]">{row.dueLabel}</span>
                        {row.dueNote ? (
                          <span
                            className={`block text-xs ${
                              row.dueTone === 'late' ? 'font-medium text-[color:var(--red-strong)]' : row.dueTone === 'soon' ? 'text-[color:var(--amber-strong)]' : 'text-[color:var(--text-3)]'
                            }`}
                          >
                            {row.dueNote}
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5">
                        <span className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-xs font-semibold ${STAGE_PILL[row.stage]}`}>
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          {row.statusLabel}
                        </span>
                        {row.autoReminders && (row.stage === 'awaiting' || row.stage === 'overdue') ? (
                          <span className="mt-1 block text-[11px] text-[color:var(--text-3)]">Auto reminders on</span>
                        ) : null}
                      </td>
                      <td className="hidden max-w-[16rem] px-3 py-3.5 text-xs text-[color:var(--text-2)] lg:table-cell">{row.activity}</td>
                      <td className="whitespace-nowrap py-3.5 pr-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {row.stage === 'overdue' && row.recipients.length > 0 ? (
                            <RecordEmailDialog
                              kind="invoice"
                              recordId={row.id}
                              purpose="reminder"
                              buttonLabel="Remind"
                              dialogTitle={`Remind about ${row.number}`}
                              hint="The email carries a View and pay button, your bank details and the PDF."
                              defaultRecipient={row.recipients.join(', ')}
                              defaultSubject={manual.subject}
                              defaultMessage={manual.message}
                              submitLabel="Send reminder"
                              buttonClassName="btn btn-ghost btn-sm"
                              onSent={() => router.refresh()}
                            />
                          ) : row.stage === 'draft' ? (
                            <Link href={href} className="btn btn-ghost btn-sm">
                              Review
                            </Link>
                          ) : null}
                          <div className="relative" ref={menu === row.id ? menuRef : undefined}>
                            <button
                              type="button"
                              onClick={() => setMenu(menu === row.id ? null : row.id)}
                              className="rounded-control px-2 py-1 text-lg leading-none text-[color:var(--text-3)] hover:bg-[var(--surface-3)] hover:text-[color:var(--text)]"
                              aria-label={`Actions for ${row.number}`}
                              aria-expanded={menu === row.id}
                            >
                              ···
                            </button>
                            {menu === row.id ? (
                              <div className="absolute right-0 z-20 mt-1 w-52 overflow-hidden rounded-card border border-[color:var(--border)] bg-[var(--bg)] py-1 text-left text-sm shadow-[var(--shadow-lg)]">
                                <Link href={href} className="block px-4 py-2 hover:bg-[var(--surface-2)]">
                                  Open
                                </Link>
                                {row.stage !== 'cancelled' && row.stage !== 'paid' ? (
                                  <button type="button" onClick={() => void copyLink(row)} className="block w-full px-4 py-2 text-left hover:bg-[var(--surface-2)]">
                                    Copy pay link
                                  </button>
                                ) : null}
                                {row.stage === 'awaiting' || row.stage === 'overdue' ? (
                                  <Link href={`${href}?record=1`} className="block px-4 py-2 hover:bg-[var(--surface-2)]">
                                    Record payment
                                  </Link>
                                ) : null}
                                <a href={`/api/invoices/${row.id}/pdf`} className="block px-4 py-2 hover:bg-[var(--surface-2)]">
                                  Download PDF
                                </a>
                                {links[row.id] ? (
                                  <a href={links[row.id]} target="_blank" rel="noopener noreferrer" className="block px-4 py-2 hover:bg-[var(--surface-2)]">
                                    Client view
                                  </a>
                                ) : null}
                                {row.stage === 'draft' || row.stage === 'awaiting' || row.stage === 'overdue' ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMenu(null)
                                      setCancelRow(row)
                                    }}
                                    className="block w-full border-t border-[color:var(--border)] px-4 py-2 text-left text-[color:var(--red-strong)] hover:bg-[var(--surface-2)]"
                                  >
                                    Cancel invoice
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={cancelRow !== null}
        onOpenChange={(open) => {
          if (!open) setCancelRow(null)
        }}
        title={`Cancel ${cancelRow?.number ?? 'invoice'}?`}
        description="It stays on record as cancelled and stops any reminders. The client link stops working."
        confirmLabel="Cancel invoice"
        onConfirm={() => cancelRow && void cancelInvoice(cancelRow)}
        loading={busy}
        variant="warning"
      />
    </div>
  )
}
