'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import PageHeader from '@/components/ui/PageHeader'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import RecordEmailDialog from '@/components/os/RecordEmailDialog'
import { formatMoney } from '@/lib/money'
import type { CurrencyAmounts } from '@/lib/invoices/list'
import type { QuoteKpis, QuoteRow, QuoteStage } from '@/lib/quotes/list'
import { QUOTE_STAGE_PILL } from './stage'

type Tab = 'all' | QuoteStage | 'archived'

const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Drafts' },
  { value: 'open', label: 'Awaiting reply' },
  { value: 'expired', label: 'Expired' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined' },
  { value: 'archived', label: 'Archived' },
]

function Amounts({ amounts, monthly = [], tone = 'text-[color:var(--text)]' }: { amounts: CurrencyAmounts; monthly?: CurrencyAmounts; tone?: string }) {
  // Monthly-only: lead with the monthly fee rather than a £0.00 one-off figure.
  if (amounts.length === 0 && monthly.length > 0) {
    const [first, ...rest] = monthly
    return (
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className={`text-2xl font-semibold tabular-nums tracking-tight ${tone}`}>{formatMoney(first.amount, first.currency)}</span>
        <span className={`text-sm font-medium ${tone}`}>a month</span>
        {rest.map((a) => (
          <span key={a.currency} className={`text-sm font-semibold tabular-nums ${tone}`}>
            + {formatMoney(a.amount, a.currency)} a month
          </span>
        ))}
      </span>
    )
  }
  if (amounts.length === 0) return <span className={`text-2xl font-semibold tabular-nums ${tone}`}>£0.00</span>
  const [first, ...rest] = amounts
  return (
    <span className="block">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className={`text-2xl font-semibold tabular-nums tracking-tight ${tone}`}>{formatMoney(first.amount, first.currency)}</span>
        {rest.map((a) => (
          <span key={a.currency} className={`text-sm font-semibold tabular-nums ${tone}`}>
            + {formatMoney(a.amount, a.currency)}
          </span>
        ))}
      </span>
      {monthly.length > 0 ? (
        <span className="mt-0.5 block text-sm font-medium tabular-nums text-[color:var(--text-2)]">
          + {monthly.map((a) => formatMoney(a.amount, a.currency)).join(' + ')} a month
        </span>
      ) : null}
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export default function QuoteListClient({
  rows,
  kpis,
  links,
  recipients,
  accounts,
  initialTab,
  initialAccount,
  initialQuery,
}: {
  rows: QuoteRow[]
  kpis: QuoteKpis
  links: Record<string, string>
  recipients: Record<string, string>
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
  const [busy, setBusy] = useState<string | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [archivedIds, setArchivedIds] = useState<Map<string, boolean>>(new Map())
  const [deleting, setDeleting] = useState<QuoteRow[] | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const p = new URLSearchParams()
    if (tab !== 'all') p.set('status', tab)
    if (account) p.set('account', account)
    if (query.trim()) p.set('q', query.trim())
    const qs = p.toString()
    window.history.replaceState(null, '', qs ? `/quotes?${qs}` : '/quotes')
  }, [tab, account, query])

  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menu])

  // Optimistic archive / delete, so the row moves before the refresh lands.
  const live = useMemo(
    () =>
      rows
        .filter((r) => !hidden.has(r.id))
        .map((r) => (archivedIds.has(r.id) ? { ...r, archived: archivedIds.get(r.id) as boolean } : r)),
    [rows, hidden, archivedIds]
  )

  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase()
    return live.filter((r) => {
      if (account && r.accountId !== account) return false
      if (!q) return true
      return [r.number, r.title, r.client ?? '', r.value.toFixed(2), String(r.value)].some((v) => v.toLowerCase().includes(q))
    })
  }, [live, account, query])

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, draft: 0, open: 0, expired: 0, accepted: 0, declined: 0, archived: 0 }
    for (const r of scoped) {
      if (r.archived) {
        c.archived += 1
        continue
      }
      c[r.stage] += 1
      c.all += 1
    }
    return c
  }, [scoped])

  const visible = useMemo(() => {
    const list = scoped.filter((r) => (tab === 'archived' ? r.archived : !r.archived && (tab === 'all' || r.stage === tab)))
    // Live quotes first (soonest to expire), then drafts, then decided ones newest first.
    const rank: Record<QuoteStage, number> = { open: 0, draft: 1, expired: 2, accepted: 3, declined: 4 }
    return [...list].sort((a, b) => {
      if (rank[a.stage] !== rank[b.stage]) return rank[a.stage] - rank[b.stage]
      if (a.stage === 'open') return (a.validUntil ?? '9999').localeCompare(b.validUntil ?? '9999')
      return b.sortKey.localeCompare(a.sortKey)
    })
  }, [scoped, tab])

  const selectedRows = visible.filter((r) => selected.has(r.id))
  const allChecked = visible.length > 0 && visible.every((r) => selected.has(r.id))

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function copyLink(row: QuoteRow) {
    setMenu(null)
    let url = links[row.id]
    if (!url) {
      setBusy(row.id)
      try {
        const res = await fetch(`/api/quotes/${row.id}/publish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        })
        const data = (await res.json().catch(() => ({}))) as { public_url?: string; error?: string; failures?: string[] }
        if (!res.ok || !data.public_url) {
          toast.error(data.failures?.length ? `Not ready to share: ${data.failures.join(' ')}` : data.error ?? 'Could not create the link')
          return
        }
        url = data.public_url
        router.refresh()
      } finally {
        setBusy(null)
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      toast.success(row.stage === 'draft' ? 'Client link copied. The quote is now marked as sent.' : 'Client link copied')
    } catch {
      toast.error('Could not copy the link')
    }
  }

  async function convert(row: QuoteRow) {
    setMenu(null)
    setBusy(row.id)
    try {
      const res = await fetch(`/api/quotes/${row.id}/convert`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { invoice_id?: string; error?: string }
      if (!res.ok || !data.invoice_id) {
        toast.error(data.error ?? 'Could not convert')
        return
      }
      router.push(`/invoicing/${data.invoice_id}`)
    } finally {
      setBusy(null)
    }
  }

  async function setArchived(targets: QuoteRow[], archived: boolean) {
    setMenu(null)
    if (targets.length === 0) return
    const ids = targets.map((t) => t.id)
    setArchivedIds((prev) => {
      const next = new Map(prev)
      ids.forEach((id) => next.set(id, archived))
      return next
    })
    setSelected(new Set())
    const results = await Promise.all(
      ids.map((id) =>
        fetch(`/api/quotes/${id}/archive`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ archived }),
        }).then(async (res) => (res.ok ? null : (((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not update the quote')))
      )
    )
    const failed = results.filter((r): r is string => Boolean(r))
    if (failed.length) {
      // Put the rows back where they were.
      setArchivedIds((prev) => {
        const next = new Map(prev)
        ids.forEach((id) => next.delete(id))
        return next
      })
      toast.error(failed[0])
      return
    }
    const label = targets.length === 1 ? targets[0].number : plural(targets.length, 'quote')
    toast.success(archived ? `${label} archived` : `${label} restored`, {
      action: { label: 'Undo', onClick: () => void setArchived(targets, !archived) },
    })
    router.refresh()
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      const results = await Promise.all(
        deleting.map((r) =>
          fetch(`/api/quotes/${r.id}`, { method: 'DELETE' }).then(async (res) => ({
            id: r.id,
            error: res.ok ? null : (((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not delete the quote'),
          }))
        )
      )
      const done = results.filter((r) => !r.error).map((r) => r.id)
      const failed = results.filter((r) => r.error)
      if (done.length) {
        setHidden((prev) => new Set([...prev, ...done]))
        toast.success(done.length === 1 ? `${deleting.find((r) => r.id === done[0])?.number} deleted` : `${plural(done.length, 'quote')} deleted`)
      }
      if (failed.length) toast.error(failed[0].error)
      setDeleting(null)
      setSelected(new Set())
      router.refresh()
    } finally {
      setDeleteBusy(false)
    }
  }

  function bulkPdfs() {
    selectedRows.forEach((r, i) => {
      window.setTimeout(() => {
        const a = document.createElement('a')
        a.href = `/api/quotes/${r.id}/pdf`
        a.download = `${r.number}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
      }, i * 400)
    })
  }

  const menuItem = 'block w-full px-4 py-2 text-left hover:bg-[var(--surface-2)]'

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Commercial"
        title="Quotes"
        actions={
          <Link href="/quotes/new" className="btn btn-primary">
            New quote
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Awaiting reply"
          sub={kpis.openCount === 0 ? 'No quotes out with clients' : `${plural(kpis.openCount, 'quote')} · ${kpis.openViewed} viewed`}
        >
          <Amounts amounts={kpis.open} monthly={kpis.openMonthly} />
        </Kpi>
        <Kpi
          label="Expiring in 7 days"
          sub={
            kpis.expiringCount === 0
              ? 'Nothing about to lapse'
              : `${plural(kpis.expiringCount, 'quote')} · soonest ${kpis.soonestDays === 0 ? 'today' : `in ${plural(kpis.soonestDays ?? 0, 'day')}`}`
          }
        >
          <Amounts amounts={kpis.expiring} monthly={kpis.expiringMonthly} tone={kpis.expiringCount > 0 ? 'text-[color:var(--amber-strong)]' : 'text-[color:var(--text)]'} />
        </Kpi>
        <Kpi label="Won in the last 90 days" sub={plural(kpis.won90Count, 'quote')}>
          <Amounts amounts={kpis.won90} monthly={kpis.won90Monthly} tone="text-[color:var(--emerald-strong)]" />
        </Kpi>
        <Kpi label="Win rate" sub={kpis.decided90 ? `${kpis.won90Count} of ${kpis.decided90} decided in 90 days` : 'Nothing decided in 90 days'}>
          <span className="text-2xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]">{kpis.winRate === null ? '-' : `${kpis.winRate}%`}</span>
        </Kpi>
      </div>

      <div className="os-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--border)] px-4 pt-2">
          <nav className="-mb-px flex flex-1 gap-1 overflow-x-auto" aria-label="Quote status">
            {TABS.map((t) => {
              const active = tab === t.value
              const n = counts[t.value]
              if ((t.value === 'declined' || t.value === 'expired' || t.value === 'archived') && n === 0 && !active) return null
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
                      t.value === 'expired' && n > 0 ? 'bg-[var(--amber-dim)] text-[color:var(--amber-strong)]' : 'bg-[var(--surface-2)] text-[color:var(--text-2)]'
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
              placeholder="Search client, title or number"
              className="os-input w-full px-3 py-2 text-sm sm:w-64"
              aria-label="Search quotes"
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
            <button type="button" onClick={bulkPdfs} className="btn btn-ghost btn-sm">
              Download PDFs
            </button>
            {tab === 'archived' ? (
              <button type="button" onClick={() => void setArchived(selectedRows, false)} className="btn btn-ghost btn-sm">
                Restore
              </button>
            ) : (
              <button type="button" onClick={() => void setArchived(selectedRows, true)} className="btn btn-ghost btn-sm">
                Archive
              </button>
            )}
            {selectedRows.some((r) => !r.deleteBlocked) ? (
              <button
                type="button"
                onClick={() => setDeleting(selectedRows.filter((r) => !r.deleteBlocked))}
                className="btn btn-ghost btn-sm text-[color:var(--red-strong)]"
              >
                Delete{selectedRows.some((r) => r.deleteBlocked) ? ` ${selectedRows.filter((r) => !r.deleteBlocked).length}` : ''}
              </button>
            ) : null}
            <button type="button" onClick={() => setSelected(new Set())} className="ml-auto text-xs text-[color:var(--text-2)] underline underline-offset-2">
              Clear
            </button>
          </div>
        ) : null}

        {visible.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-[color:var(--text)]">
              {query || account ? 'No quotes match.' : tab === 'archived' ? 'Nothing archived.' : tab === 'open' ? 'Nothing out with clients right now.' : tab === 'draft' ? 'No drafts.' : 'No quotes here yet.'}
            </p>
            {!query && !account && tab === 'all' ? (
              <Link href="/quotes/new" className="btn btn-primary mt-4 inline-flex">
                Create your first quote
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
                  <th className="os-label px-3 py-3 text-right">Value</th>
                  <th className="os-label px-3 py-3">Valid until</th>
                  <th className="os-label px-3 py-3">Status</th>
                  <th className="os-label hidden px-3 py-3 lg:table-cell">Last activity</th>
                  <th className="w-32 py-3 pr-4" />
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const href = `/quotes/${row.id}`
                  const to = recipients[row.id]
                  const chase = row.stage === 'open' && row.validTone === 'soon' && to
                  return (
                    <tr
                      key={row.id}
                      className={`group border-b border-[color:var(--border)] last:border-b-0 hover:bg-[var(--surface-2)] ${selected.has(row.id) ? 'bg-[var(--accent-dim)]/40' : ''}`}
                    >
                      <td className="py-3.5 pl-4 align-middle">
                        <input type="checkbox" aria-label={`Select ${row.number}`} checked={selected.has(row.id)} onChange={() => toggle(row.id)} />
                      </td>
                      <td className="max-w-[22rem] px-3 py-3.5">
                        <Link href={href} className="block">
                          {row.client ? (
                            <span className="font-semibold text-[color:var(--text)] group-hover:underline">{row.client}</span>
                          ) : (
                            <span className="font-semibold text-[color:var(--amber-strong)]">No client set</span>
                          )}
                          <span className="block truncate text-xs text-[color:var(--text-3)]">
                            <span className="md:hidden">{row.number} · </span>
                            {row.title}
                          </span>
                        </Link>
                      </td>
                      <td className="hidden px-3 py-3.5 font-mono text-[13px] text-[color:var(--text-2)] md:table-cell">
                        <Link href={href}>{row.number}</Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums">
                        {row.value <= 0 && row.monthly > 0 ? (
                          <>
                            <span className="font-semibold text-[color:var(--text)]">{formatMoney(row.monthly, row.currency)}</span>
                            <span className="block text-xs text-[color:var(--text-3)]">a month</span>
                          </>
                        ) : (
                          <>
                            <span className="font-semibold text-[color:var(--text)]">{formatMoney(row.value, row.currency)}</span>
                            {row.monthly > 0 ? <span className="block text-xs text-[color:var(--text-3)]">then {formatMoney(row.monthly, row.currency)} a month</span> : null}
                          </>
                        )}
                        {row.maxValue !== null ? (
                          <span className="block text-xs text-[color:var(--text-3)]">up to {formatMoney(row.maxValue, row.currency)}</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5">
                        <span className="text-[color:var(--text)]">{row.validLabel}</span>
                        {row.validNote ? (
                          <span
                            className={`block text-xs ${
                              row.validTone === 'late'
                                ? 'font-medium text-[color:var(--red-strong)]'
                                : row.validTone === 'soon'
                                  ? 'text-[color:var(--amber-strong)]'
                                  : 'text-[color:var(--text-3)]'
                            }`}
                          >
                            {row.validNote}
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5">
                        <span className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-xs font-semibold ${QUOTE_STAGE_PILL[row.stage]}`}>
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          {row.statusLabel}
                        </span>
                      </td>
                      <td className="hidden max-w-[16rem] px-3 py-3.5 text-xs text-[color:var(--text-2)] lg:table-cell">{row.activity}</td>
                      <td className="whitespace-nowrap py-3.5 pr-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {chase ? (
                            <RecordEmailDialog
                              kind="quote"
                              recordId={row.id}
                              buttonLabel="Follow up"
                              dialogTitle={`Follow up on ${row.number}`}
                              hint="The email carries a View proposal button and the PDF."
                              defaultRecipient={to}
                              defaultSubject={`Your proposal: ${row.title}`}
                              defaultMessage={`Hi,\n\nJust a quick nudge on the proposal for ${row.title}. It is valid until ${row.validLabel}, and you can accept it online in a couple of clicks.\n\nAny questions, just reply.\n\nBest,\nRob`}
                              submitLabel="Send"
                              buttonClassName="btn btn-ghost btn-sm"
                              onSent={() => router.refresh()}
                            />
                          ) : row.stage === 'draft' ? (
                            <Link href={href} className="btn btn-ghost btn-sm">
                              Review
                            </Link>
                          ) : row.stage === 'accepted' && !row.converted ? (
                            <button type="button" onClick={() => void convert(row)} disabled={busy === row.id} className="btn btn-ghost btn-sm">
                              {busy === row.id ? 'Converting…' : 'Invoice'}
                            </button>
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
                                <Link href={href} className={menuItem}>
                                  Open
                                </Link>
                                {row.stage === 'draft' || row.stage === 'open' ? (
                                  <button type="button" onClick={() => void copyLink(row)} disabled={busy === row.id} className={menuItem}>
                                    Copy client link
                                  </button>
                                ) : null}
                                <a href={`/api/quotes/${row.id}/pdf`} className={menuItem}>
                                  Download PDF
                                </a>
                                {links[row.id] ? (
                                  <a href={links[row.id]} target="_blank" rel="noopener noreferrer" className={menuItem}>
                                    Client view
                                  </a>
                                ) : (
                                  <a href={`/quotes/${row.id}/preview`} target="_blank" rel="noopener noreferrer" className={menuItem}>
                                    Preview as client
                                  </a>
                                )}
                                {row.stage === 'draft' || row.stage === 'open' ? (
                                  <Link href={`/quotes/${row.id}/edit`} className={menuItem}>
                                    Edit
                                  </Link>
                                ) : null}
                                {row.stage === 'accepted' && !row.converted ? (
                                  <button type="button" onClick={() => void convert(row)} className={`${menuItem} border-t border-[color:var(--border)]`}>
                                    Convert to invoice
                                  </button>
                                ) : null}
                                <div className="border-t border-[color:var(--border)]">
                                  <button type="button" onClick={() => void setArchived([row], !row.archived)} className={menuItem}>
                                    {row.archived ? 'Restore from archive' : 'Archive'}
                                  </button>
                                  {row.deleteBlocked ? (
                                    <p className="px-4 pb-2 pt-1 text-xs text-[color:var(--text-3)]">{row.deleteBlocked}</p>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setMenu(null)
                                        setDeleting([row])
                                      }}
                                      className={`${menuItem} text-[color:var(--red-strong)]`}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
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
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) setDeleting(null)
        }}
        title={deleting && deleting.length === 1 ? `Delete ${deleting[0].number}?` : `Delete ${plural(deleting?.length ?? 0, 'quote')}?`}
        description={`${deleting && deleting.length === 1 ? 'It disappears' : 'They disappear'} from every list and any client link stops working. If you might want it later, archive it instead.`}
        items={deleting && deleting.length > 1 ? deleting.map((r) => `${r.number} · ${r.client ?? 'No client'} · ${r.title}`) : undefined}
        itemsLabel="Quotes to delete"
        banner={
          selectedRows.some((r) => r.deleteBlocked) && deleting && deleting.length > 1 ? (
            <p className="rounded-control bg-[var(--amber-dim)] px-3 py-2 text-xs text-[color:var(--amber-strong)]">
              Accepted and invoiced quotes in your selection are skipped. Archive those instead.
            </p>
          ) : undefined
        }
        confirmLabel={deleting && deleting.length > 1 ? `Delete ${deleting.length}` : 'Delete quote'}
        secondaryAction={
          deleting && deleting.some((r) => !r.archived)
            ? {
                label: 'Archive instead',
                onClick: () => {
                  const targets = deleting
                  setDeleting(null)
                  void setArchived(targets, true)
                },
              }
            : undefined
        }
        onConfirm={() => void confirmDelete()}
        loading={deleteBusy}
      />
    </div>
  )
}
