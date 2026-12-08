'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import PageHeader from '@/components/ui/PageHeader'
import { formatMoney } from '@/lib/money'
import {
  ENGAGEMENT_STATUS_TONE,
  ENGAGEMENT_TABS,
  hoursState,
  sumByCurrency,
  termState,
  fmtHours,
  type AttentionItem,
  type EngagementTab,
  type Tone,
} from '@/lib/engagements/view'

export type EngagementListRow = {
  id: string
  name: string
  code: string | null
  status: string
  tab: Exclude<EngagementTab, 'all'>
  client: string | null
  billedVia: string | null
  internal: boolean
  currency: string
  retainer: number | null
  dayRate: number | null
  hoursUsed: number
  hoursIncluded: number | null
  period: string | null
  startDate: string
  endDate: string | null
  noticeDate: string | null
  autoRenews: boolean
  renewalTermMonths: number | null
  openProjects: number
  attention: AttentionItem[]
}

export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-[color:var(--text-3)]',
  soon: 'text-[color:var(--amber-strong)]',
  late: 'font-medium text-[color:var(--red-strong)]',
  muted: 'text-[color:var(--text-3)]',
}

export function HoursBar({ used, included, compact = false }: { used: number; included: number | null; compact?: boolean }) {
  const s = hoursState(used, included)
  return (
    <div className={compact ? 'w-full max-w-[9.5rem]' : 'w-full'}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold tabular-nums text-[color:var(--text)]">{s.label}</span>
        {s.pct !== null ? <span className={`text-xs tabular-nums ${s.tone === 'ok' ? 'text-[color:var(--text-3)]' : TONE_TEXT[s.tone]}`}>{s.pct}%</span> : null}
      </div>
      {s.pct !== null ? (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-pill bg-[var(--surface-3)]">
          <div
            className={`h-full rounded-pill ${s.tone === 'late' ? 'bg-[var(--red)]' : s.tone === 'soon' ? 'bg-[var(--amber)]' : 'bg-[var(--accent)]'}`}
            style={{ width: `${Math.min(100, s.pct)}%` }}
          />
        </div>
      ) : null}
    </div>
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

const big = 'text-2xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]'

export default function EngagementsClient({
  rows,
  today,
  initialTab,
  initialQuery,
}: {
  rows: EngagementListRow[]
  today: string
  initialTab: string
  initialQuery: string
}) {
  const [tab, setTab] = useState<EngagementTab>(ENGAGEMENT_TABS.some((t) => t.value === initialTab) ? (initialTab as EngagementTab) : 'active')
  const [query, setQuery] = useState(initialQuery)

  useEffect(() => {
    const p = new URLSearchParams()
    if (tab !== 'active') p.set('tab', tab)
    if (query.trim()) p.set('q', query.trim())
    const qs = p.toString()
    window.history.replaceState(null, '', qs ? `/engagements?${qs}` : '/engagements')
  }, [tab, query])

  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => [r.name, r.code ?? '', r.client ?? '', r.billedVia ?? ''].some((v) => v.toLowerCase().includes(q)))
  }, [rows, query])

  const counts = useMemo(() => {
    const c: Record<EngagementTab, number> = { active: 0, paused: 0, ended: 0, all: scoped.length }
    for (const r of scoped) c[r.tab] += 1
    return c
  }, [scoped])

  const visible = useMemo(() => {
    const list = tab === 'all' ? scoped : scoped.filter((r) => r.tab === tab)
    // Anything that needs attention first, then by name.
    return [...list].sort((a, b) => {
      const aw = a.attention.some((x) => x.tone === 'late') ? 0 : a.attention.length ? 1 : 2
      const bw = b.attention.some((x) => x.tone === 'late') ? 0 : b.attention.length ? 1 : 2
      if (aw !== bw) return aw - bw
      return a.name.localeCompare(b.name)
    })
  }, [scoped, tab])

  const kpis = useMemo(() => {
    const active = rows.filter((r) => r.tab === 'active')
    const paused = rows.filter((r) => r.status === 'Paused').length
    const drafts = rows.filter((r) => r.status === 'Draft').length
    const retainers = sumByCurrency(active.map((r) => ({ amount: r.retainer, currency: r.currency })))
    const capped = active.filter((r) => r.hoursIncluded != null)
    const used = active.reduce((s, r) => s + r.hoursUsed, 0)
    const included = capped.reduce((s, r) => s + (r.hoursIncluded ?? 0), 0)
    const over = capped.filter((r) => r.hoursUsed > (r.hoursIncluded ?? 0)).length
    const attention = rows.flatMap((r) => r.attention.map((a) => ({ ...a, row: r })))
    return { active: active.length, paused, drafts, retainers, used, included, over, attention }
  }, [rows])

  const attentionSummary = useMemo(() => {
    const by = new Map<string, number>()
    for (const a of kpis.attention) by.set(a.key, (by.get(a.key) ?? 0) + 1)
    const label: Record<string, [string, string]> = {
      notice: ['notice due', 'notices due'],
      hours: ['over allowance', 'over allowance'],
      overdue: ['with overdue invoices', 'with overdue invoices'],
      fees: ['with fees to invoice', 'with fees to invoice'],
      approvals: ['awaiting approval', 'awaiting approval'],
    }
    const parts = [...by.entries()].map(([k, n]) => `${n} ${label[k]?.[n === 1 ? 0 : 1] ?? k}`)
    return parts.length > 2 ? `${parts.slice(0, 2).join(' · ')} · ${parts.length - 2} more` : parts.join(' · ')
  }, [kpis.attention])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Delivery"
        title="Engagements"
        actions={
          <Link className="btn btn-primary" href="/engagements/new">
            New engagement
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active engagements" sub={kpis.paused || kpis.drafts ? `${kpis.drafts} draft · ${kpis.paused} paused` : 'Nothing paused'}>
          <span className={big}>{kpis.active}</span>
        </Kpi>
        <Kpi label="Monthly retainers" sub={`Across ${kpis.active} active`}>
          {kpis.retainers.length === 0 ? (
            <span className={big}>£0</span>
          ) : (
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className={big}>{formatMoney(kpis.retainers[0].amount, kpis.retainers[0].currency)}</span>
              {kpis.retainers.slice(1).map((r) => (
                <span key={r.currency} className="text-sm font-semibold tabular-nums text-[color:var(--text)]">
                  + {formatMoney(r.amount, r.currency)}
                </span>
              ))}
            </span>
          )}
        </Kpi>
        <Kpi
          label="Hours this billing month"
          sub={kpis.over > 0 ? <span className="text-[color:var(--red-strong)]">{kpis.over} over allowance</span> : kpis.included ? `of ${fmtHours(kpis.included)}h included` : 'No allowances set'}
        >
          <span className={big}>{fmtHours(kpis.used)}h</span>
        </Kpi>
        <Kpi label="Needs attention" sub={kpis.attention.length ? attentionSummary : 'All clear'}>
          <span className={`${big} ${kpis.attention.some((a) => a.tone === 'late') ? 'text-[color:var(--red-strong)]!' : ''}`}>
            {new Set(kpis.attention.map((a) => a.row.id)).size}
          </span>
        </Kpi>
      </div>

      <div className="os-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-[color:var(--border)] px-4 pt-2">
          <nav className="-mb-px flex flex-1 gap-1 overflow-x-auto" aria-label="Engagement status">
            {ENGAGEMENT_TABS.map((t) => {
              const active = tab === t.value
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTab(t.value)}
                  className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition ${
                    active ? 'border-[color:var(--text)] text-[color:var(--text)]' : 'border-transparent text-[color:var(--text-3)] hover:text-[color:var(--text)]'
                  }`}
                >
                  {t.label}
                  <span className="rounded-pill bg-[var(--surface-2)] px-2 py-0.5 text-[11px] tabular-nums text-[color:var(--text-2)]">{counts[t.value]}</span>
                </button>
              )
            })}
          </nav>
          <div className="w-full pb-2 sm:w-auto">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, code or client"
              className="os-input w-full px-3 py-2 text-sm sm:w-64"
              aria-label="Search engagements"
            />
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-[color:var(--text)]">
              {query ? 'No engagements match.' : tab === 'ended' ? 'Nothing has ended yet.' : tab === 'paused' ? 'No drafts or paused engagements.' : 'No active engagements.'}
            </p>
            {!query && rows.length === 0 ? (
              <Link href="/engagements/new" className="btn btn-primary mt-4 inline-flex">
                Create your first engagement
              </Link>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-[color:var(--border)] bg-[var(--surface-2)] text-left">
                  <th className="os-label py-3 pl-4 pr-3">Engagement</th>
                  <th className="os-label hidden px-3 py-3 md:table-cell">Hours this month</th>
                  <th className="os-label px-3 py-3 text-right">Retainer</th>
                  <th className="os-label hidden px-3 py-3 lg:table-cell">Term</th>
                  <th className="os-label py-3 pl-3 pr-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const href = `/engagements/${r.id}`
                  const term = termState(
                    { status: r.status, end_date: r.endDate, notice_date: r.noticeDate, auto_renews: r.autoRenews, renewal_term_months: r.renewalTermMonths },
                    today
                  )
                  // The term column already shows the notice date, so the status column shows the rest.
                  const rest = r.attention.filter((a) => a.key !== 'notice')
                  const top = rest[0]
                  return (
                    <tr key={r.id} className="group border-b border-[color:var(--border)] last:border-b-0 hover:bg-[var(--surface-2)]">
                      <td className="py-3.5 pl-4 pr-3">
                        <Link href={href} className="block min-w-[14rem]">
                          <span className="font-semibold text-[color:var(--text)] group-hover:underline">{r.name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[color:var(--text-3)]">
                            {r.code ? <span className="os-mono">{r.code}</span> : null}
                            {r.code ? <span aria-hidden>·</span> : null}
                            <span>{r.internal ? 'Internal' : r.client ?? 'No client'}</span>
                            {r.billedVia ? <span>via {r.billedVia}</span> : null}
                            {r.openProjects ? (
                              <>
                                <span aria-hidden>·</span>
                                <span>
                                  {r.openProjects} project{r.openProjects === 1 ? '' : 's'}
                                </span>
                              </>
                            ) : null}
                          </span>
                        </Link>
                      </td>
                      <td className="hidden px-3 py-3.5 md:table-cell">
                        <Link href={`${href}?tab=time`} className="block">
                          <HoursBar used={r.hoursUsed} included={r.hoursIncluded} compact />
                          {r.period ? <span className="mt-1 block text-[11px] text-[color:var(--text-3)]">{r.period}</span> : null}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums">
                        {r.retainer != null ? (
                          <span className="font-semibold text-[color:var(--text)]">
                            {formatMoney(r.retainer, r.currency)}
                            <span className="font-normal text-[color:var(--text-3)]">/mo</span>
                          </span>
                        ) : (
                          <span className="text-[color:var(--text-3)]">-</span>
                        )}
                        {r.dayRate != null ? <span className="block text-xs text-[color:var(--text-3)]">{formatMoney(r.dayRate, r.currency)}/day</span> : null}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-3.5 lg:table-cell">
                        <span className="text-[color:var(--text)]">{term.label}</span>
                        {term.note ? <span className={`block text-xs ${TONE_TEXT[term.tone]}`}>{term.note}</span> : null}
                      </td>
                      <td className="py-3.5 pl-3 pr-4">
                        <span className={`status-badge status-${ENGAGEMENT_STATUS_TONE[r.status] ?? 'grey'}`}>{r.status}</span>
                        {top ? (
                          <span className={`mt-1 block max-w-[13rem] text-[11px] ${TONE_TEXT[top.tone]}`}>
                            {top.text}
                            {rest.length > 1 ? ` · ${rest.length - 1} more` : ''}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
