import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import LedgerNotReady from '@/components/os/LedgerNotReady'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { reportDef } from '@/lib/books/reports/catalogue'
import { formatCell } from '@/lib/books/reports/format'
import { COMPARE_LABELS, PERIOD_KINDS, PERIOD_LABELS, parsePeriodSpec, specParams, stepSpec, type PeriodSpec } from '@/lib/books/reports/period'
import { DIMENSIONS, DIMENSION_LABELS, parseDimensionFilter } from '@/lib/books/reports/dimensions'
import { parseGroupBy, parseLedgerFilter, runReport } from '@/lib/books/reports/run'
import { listSavedReports } from '@/lib/books/reports/saved'
import { SaveReportButton } from '@/components/os/SavedReportsClient'
import TagPicker from '@/components/os/TagPicker'
import { isReportKey, type ReportRow } from '@/lib/books/reports/types'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ report: string }> }) {
  const { report } = await params
  return { title: isReportKey(report) ? reportDef(report).title : 'Report' }
}

const ROW_STYLE: Record<ReportRow['kind'], string> = {
  heading: 'font-semibold text-[color:var(--accent-strong)]',
  line: '',
  subtotal: 'font-semibold',
  total: 'font-semibold border-t-2 border-[color:var(--text-3)]',
  spacer: '',
}

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ report: string }>
  searchParams?: Promise<Record<string, string | undefined>>
}) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const { report } = await params
  if (!isReportKey(report)) notFound()
  const def = reportDef(report)
  const query = (searchParams ? await searchParams : undefined) ?? {}
  const spec = parsePeriodSpec(query, londonToday(), def.defaults)
  const filter = parseLedgerFilter(query)
  const dims = def.dimensions ? parseDimensionFilter(query) : {}
  const by = parseGroupBy(query.by)
  const db = supabase as unknown as SupabaseClient
  const [result, saved] = await Promise.all([
    runReport(db, report, { spec, filter, dims, by }),
    query.saved ? listSavedReports(db) : Promise.resolve({ ready: true, reports: [] }),
  ])
  const savedReport = saved.reports.find((r) => r.id === query.saved) ?? null

  /** Everything that defines this view, as query parameters. */
  const viewParams = (s: PeriodSpec): Record<string, string> => {
    const out: Record<string, string> = { ...specParams(s) }
    for (const [k, v] of Object.entries({ account: filter.account, party: filter.party, type: filter.type, q: filter.q, ...dims })) if (v) out[k] = v
    if (report === 'profitability') out.by = by
    return out
  }
  const qs = (s: PeriodSpec, extra: Record<string, string> = {}) => new URLSearchParams({ ...viewParams(s), ...extra }).toString()
  const exportHref = (format: 'xlsx' | 'pdf') => `/api/books/reports/${report}?${qs(spec, { format })}`

  const header = (
    <PageHeader
      eyebrow="Reports"
      title={savedReport?.name ?? (result.ok ? result.table.title : def.title)}
      description={def.description}
      back={{ href: '/books/reports', label: 'Reports' }}
      actions={
        result.ok ? (
          <>
            <SaveReportButton reportKey={report} params={viewParams(spec)} saved={savedReport} defaultName={savedReport?.name ?? def.title} />
            <a href={exportHref('pdf')} className="btn btn-ghost">
              PDF
            </a>
            <a href={exportHref('xlsx')} className="btn btn-primary">
              Excel
            </a>
          </>
        ) : null
      }
      tabs={<BooksTabs active="/books/reports" />}
    />
  )

  if (!result.ok) {
    return (
      <div className="space-y-6">
        {header}
        <LedgerNotReady error={result.error} />
      </div>
    )
  }

  const { table, ctx, lookups } = result
  const options = {
    client: [...lookups.clients].sort((a, b) => a[1].localeCompare(b[1])),
    engagement: [...lookups.engagements].map(([id, e]) => [id, e.name] as [string, string]).sort((a, b) => a[1].localeCompare(b[1])),
    project: [...lookups.projects].map(([id, p]) => [id, p.name] as [string, string]).sort((a, b) => a[1].localeCompare(b[1])),
    workstream: [...lookups.workstreams].sort((a, b) => a[1].localeCompare(b[1])),
  }
  const accounts = ctx.accounts.filter((a) => !a.archived)
  const showPeriod = def.basis !== 'today'

  return (
    <div className="space-y-6">
      {header}

      {showPeriod ? (
        <form className="flex flex-wrap items-end gap-3" method="get">
          <label className="text-sm">
            <span className="field-label block">Period</span>
            <select name="period" defaultValue={spec.kind} className="os-input">
              {PERIOD_KINDS.map((k) => (
                <option key={k} value={k}>
                  {def.basis === 'asAt' && k !== 'custom' ? `End of ${PERIOD_LABELS[k].toLowerCase()}` : PERIOD_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="field-label block">{def.basis === 'asAt' ? 'Containing' : 'Period containing'}</span>
            <input type="date" name="ref" defaultValue={spec.ref} className="os-input" />
          </label>
          <label className="text-sm">
            <span className="field-label block">From (custom)</span>
            <input type="date" name="from" defaultValue={spec.from} className="os-input" />
          </label>
          <label className="text-sm">
            <span className="field-label block">To (custom)</span>
            <input type="date" name="to" defaultValue={spec.to} className="os-input" />
          </label>
          {def.compares.length > 1 ? (
            <label className="text-sm">
              <span className="field-label block">Compare</span>
              <select name="compare" defaultValue={spec.compare} className="os-input">
                {def.compares.map((c) => (
                  <option key={c} value={c}>
                    {def.basis === 'asAt' && c === 'months' ? 'Each month end' : COMPARE_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {report === 'profitability' ? (
            <label className="text-sm">
              <span className="field-label block">Group by</span>
              <select name="by" defaultValue={by} className="os-input">
                {DIMENSIONS.map((d) => (
                  <option key={d} value={d}>
                    {DIMENSION_LABELS[d]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {def.dimensions
            ? DIMENSIONS.filter((d) => report !== 'profitability' || d !== by).map((d) => (
                <label key={d} className="text-sm">
                  <span className="field-label block">{DIMENSION_LABELS[d]}</span>
                  <select name={d} defaultValue={dims[d] ?? ''} className="os-input max-w-48">
                    <option value="">All</option>
                    <option value="none">Not assigned</option>
                    {options[d].map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ))
            : null}
          {query.saved ? <input type="hidden" name="saved" value={query.saved} /> : null}
          {report === 'general-ledger' ? (
            <>
              <label className="text-sm">
                <span className="field-label block">Account</span>
                <select name="account" defaultValue={filter.account ?? ''} className="os-input">
                  <option value="">All accounts</option>
                  {accounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="field-label block">Party</span>
                <input type="text" name="party" defaultValue={filter.party ?? ''} className="os-input" placeholder="Exact name" />
              </label>
              <label className="text-sm">
                <span className="field-label block">Search</span>
                <input type="text" name="q" defaultValue={filter.q ?? ''} className="os-input" placeholder="Words" />
              </label>
              {filter.type ? <input type="hidden" name="type" value={filter.type} /> : null}
            </>
          ) : null}
          <button type="submit" className="btn btn-ghost">
            Show
          </button>
          <div className="ml-auto flex gap-2">
            <Link href={`/books/reports/${report}?${qs(stepSpec(spec, ctx.yearEnd, -1), query.saved ? { saved: query.saved } : {})}`} className="btn btn-ghost" aria-label="Previous period">
              ‹ Previous
            </Link>
            <Link href={`/books/reports/${report}?${qs(stepSpec(spec, ctx.yearEnd, 1), query.saved ? { saved: query.saved } : {})}`} className="btn btn-ghost" aria-label="Next period">
              Next ›
            </Link>
          </div>
        </form>
      ) : null}

      <div>
        <p className="text-base font-semibold text-[color:var(--text)]">{table.subtitle}</p>
        {table.warnings.map((w) => (
          <p key={w} className="mt-1 text-sm text-[var(--amber-strong)]">
            {w}
          </p>
        ))}
      </div>

      <div className="os-card overflow-x-auto p-0">
        <table className="data-table">
          <thead>
            <tr>
              <th>{table.rows.some((r) => r.code) && report !== 'general-ledger' ? 'Account' : ''}</th>
              {table.columns.map((c, i) => (
                <th key={i} className={c.format === 'text' || c.format === 'date' ? '' : 'text-right'}>
                  <span className="block">{c.label}</span>
                  {c.sub ? <span className="block text-xs font-normal text-[color:var(--text-3)]">{c.sub}</span> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => {
              if (r.kind === 'spacer') {
                return (
                  <tr key={i}>
                    <td colSpan={table.columns.length + 1} />
                  </tr>
                )
              }
              const label = (
                <>
                  {r.code && report !== 'general-ledger' ? <span className="mr-2 text-xs tabular-nums text-[color:var(--text-3)]">{r.code}</span> : null}
                  {r.label}
                </>
              )
              return (
                <tr key={i} className={ROW_STYLE[r.kind]}>
                  <td className={r.kind === 'line' && report !== 'general-ledger' ? 'pl-6' : ''}>
                    {r.href ? (
                      <Link href={r.href} className="hover:text-[color:var(--accent-strong)]">
                        {label}
                      </Link>
                    ) : (
                      label
                    )}
                  </td>
                  {table.columns.map((c, j) => {
                    const value = r.cells[j] ?? null
                    const text = formatCell(value, c.format, r)
                    const href = r.hrefs?.[j]
                    const negative = typeof value === 'number' && value < 0
                    return (
                      <td
                        key={j}
                        className={`${c.format === 'text' || c.format === 'date' ? '' : 'text-right tabular-nums'} ${negative ? 'text-[var(--red-strong)]' : ''} whitespace-nowrap`}
                      >
                        {href && text ? (
                          <Link href={href} className="hover:text-[color:var(--accent-strong)] hover:underline">
                            {text}
                          </Link>
                        ) : (
                          text
                        )}
                        {c.label === 'Tagged to' && r.tag ? (
                          <span className={text ? 'ml-2' : ''}>
                            <TagPicker kind={r.tag.kind} id={r.tag.id} current={r.tag.dims} />
                          </span>
                        ) : null}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="space-y-1 text-sm text-[color:var(--text-3)]">
        {table.notes.map((n) => (
          <p key={n}>{n}</p>
        ))}
      </div>
    </div>
  )
}
