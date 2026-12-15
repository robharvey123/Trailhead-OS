import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getSearchPortfolio } from '@/lib/db/search-performance'
import { buildWindows, latestDate, pctChange, windowTotals, type DailyPoint, type Metrics } from '@/lib/growth/search-insights'
import {
  PortfolioClicksChart,
  PortfolioImpressionsChart,
  PortfolioShareChart,
  SITE_COLOURS,
  type PortfolioSeries,
} from '@/components/os/growth/SearchCharts'
import Sparkline from '@/components/os/growth/Sparkline'
import PageHeader from '@/components/ui/PageHeader'
import GrowthTabs from '@/components/os/growth/GrowthTabs'
import { HowGrowthWorks, SearchTerms } from '@/components/os/growth/GrowthGuide'
import { countWaitingFixes } from '@/lib/db/seo-fixes'

export const metadata = { title: 'Growth' }

const int = new Intl.NumberFormat('en-GB')
// Tailwind classes matching SITE_COLOURS, in the same order.
const SITE_DOTS = ['bg-[#257de0]', 'bg-[#f47230]', 'bg-[#00b894]', 'bg-[#8e5cd9]', 'bg-[#c99700]', 'bg-[#d6336c]'] as const

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function Delta({ current, prior, kind }: { current: number | null; prior: number | null; kind: 'pct' | 'position' | 'ctr' }) {
  if (current === null || prior === null) return null
  let label: string
  let good: boolean
  if (kind === 'position') {
    const d = Math.round((current - prior) * 10) / 10
    if (d === 0) return null
    label = `${d > 0 ? '+' : ''}${d}`
    good = d < 0
  } else if (kind === 'ctr') {
    const d = Math.round((current - prior) * 1000) / 10
    if (d === 0) return null
    label = `${d > 0 ? '+' : ''}${d}pt`
    good = d > 0
  } else {
    const d = pctChange(current, prior)
    if (d === null || d === 0) return null
    label = `${d > 0 ? '+' : ''}${d}%`
    good = d > 0
  }
  return (
    <span
      className={`rounded-pill px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
        good ? 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' : 'bg-[var(--red-dim)] text-[var(--red-strong)]'
      }`}
    >
      {label}
    </span>
  )
}

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-[color:var(--text-3)]">{label}</p>
      <p className="mt-0.5 flex items-center gap-1.5 text-base font-semibold tabular-nums text-[color:var(--text)]">
        {value}
        {children}
      </p>
    </div>
  )
}

const ctrText = (m: Metrics) => (m.ctr === null ? '—' : `${Math.round(m.ctr * 1000) / 10}%`)

export default async function SearchPerformancePage() {
  const supabase = await createClient()
  const [{ sites, daily }, waiting] = await Promise.all([
    getSearchPortfolio(supabase, 120),
    countWaitingFixes(supabase).catch(() => 0),
  ])

  // One anchor for the whole portfolio so every site compares the same days.
  const anchor = latestDate([...daily.values()].flat())
  const w = anchor ? buildWindows(anchor, 28) : null

  const cards = sites.map((site, i) => {
    const rows = daily.get(site.id) ?? []
    const current = w ? windowTotals(rows, w.current) : windowTotals([], { from: '', to: '' })
    const prior = w ? windowTotals(rows, w.prior) : windowTotals([], { from: '', to: '' })
    const recent = w ? rows.filter((r) => r.date >= w.current.from) : []
    return { site, colour: SITE_COLOURS[i % SITE_COLOURS.length], dot: SITE_DOTS[i % SITE_DOTS.length], current, prior, spark: recent.map((r) => r.clicks) }
  })

  // 90 days of dates for the portfolio charts, every site on every date.
  const series = (smooth: boolean, pick: (d: DailyPoint) => number): PortfolioSeries => {
    if (!anchor) return { sites: [], rows: [] }
    const dates = Array.from({ length: 90 }, (_, i) => addDays(anchor, i - 89))
    const lookup = new Map(sites.map((s) => [s.id, new Map((daily.get(s.id) ?? []).map((d) => [d.date, pick(d)]))]))
    return {
      sites: sites.map((s) => ({ id: s.id, name: s.name })),
      rows: dates.map((date, idx) => {
        const row: Record<string, number | string> = { date }
        for (const s of sites) {
          const m = lookup.get(s.id)!
          if (!smooth) row[s.id] = m.get(date) ?? 0
          else {
            let sum = 0
            for (let k = Math.max(0, idx - 6); k <= idx; k++) sum += m.get(dates[k]) ?? 0
            row[s.id] = Math.round((sum / Math.min(7, idx + 1)) * 10) / 10
          }
        }
        return row
      }),
    }
  }

  const share = cards
    .map((c) => ({ name: c.site.name, clicks: c.current.clicks, impressions: c.current.impressions }))
    .sort((a, b) => b.impressions - a.impressions)

  const totalCur = cards.reduce((s, c) => ({ clicks: s.clicks + c.current.clicks, impressions: s.impressions + c.current.impressions }), { clicks: 0, impressions: 0 })
  const totalPri = cards.reduce((s, c) => ({ clicks: s.clicks + c.prior.clicks, impressions: s.impressions + c.prior.impressions }), { clicks: 0, impressions: 0 })

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Growth"
        title="How your sites are doing in Google"
        description={
          w
            ? `Last 28 days of Google data (to ${new Date(`${w.current.to}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}), compared with the 28 days before. Click a site for the detail.`
            : 'No Google data yet. It arrives overnight.'
        }
        tabs={<GrowthTabs active="/growth/search" waiting={waiting} />}
      />

      {waiting > 0 ? (
        <Link
          href="/growth/fixes"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-5 py-4 text-sm text-[color:var(--accent-strong)]"
        >
          <span>
            <strong>{waiting} fix{waiting === 1 ? '' : 'es'} waiting for you.</strong> Review the pull requests, or do the manual steps.
          </span>
          <span className="btn btn-primary btn-sm">Open fixes</span>
        </Link>
      ) : null}

      <HowGrowthWorks />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <div className="os-card p-5">
          <p className="os-label">Visits from Google</p>
          <p className="mt-2 flex items-center gap-2">
            <span className="stat-value">{int.format(totalCur.clicks)}</span>
            <Delta current={totalCur.clicks} prior={totalPri.clicks} kind="pct" />
          </p>
        </div>
        <div className="os-card p-5">
          <p className="os-label">Times shown in Google</p>
          <p className="mt-2 flex items-center gap-2">
            <span className="stat-value">{int.format(totalCur.impressions)}</span>
            <Delta current={totalCur.impressions} prior={totalPri.impressions} kind="pct" />
          </p>
        </div>
        <div className="os-card p-5">
          <p className="os-label">Click rate</p>
          <p className="mt-2 flex items-center gap-2">
            <span className="stat-value">
              {totalCur.impressions > 0 ? `${Math.round((totalCur.clicks / totalCur.impressions) * 1000) / 10}%` : '—'}
            </span>
          </p>
        </div>
        <div className="os-card p-5">
          <p className="os-label">Sites watched</p>
          <p className="mt-2">
            <span className="stat-value">{sites.length}</span>
          </p>
        </div>
      </div>

      <SearchTerms />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <Link
            key={c.site.id}
            href={`/growth/${c.site.id}`}
            className="block rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-5 shadow-[var(--shadow-sm)] transition hover:border-[color:var(--border-light)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${c.dot}`} aria-hidden="true" />
                <div>
                  <p className="font-medium text-[color:var(--text)]">{c.site.name}</p>
                  <p className="text-xs text-[color:var(--text-3)]">
                    {c.site.domain}
                    {c.site.is_client ? ' · client' : ''}
                  </p>
                </div>
              </div>
              <div className="h-[30px]">{c.spark.length >= 2 ? <Sparkline values={c.spark} stroke={c.colour} /> : null}</div>
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2">
              <Stat label="Visits" value={int.format(c.current.clicks)}>
                <Delta current={c.current.clicks} prior={c.prior.clicks} kind="pct" />
              </Stat>
              <Stat label="Shown" value={int.format(c.current.impressions)}>
                <Delta current={c.current.impressions} prior={c.prior.impressions} kind="pct" />
              </Stat>
              <Stat label="Click rate" value={ctrText(c.current)}>
                <Delta current={c.current.ctr} prior={c.prior.ctr} kind="ctr" />
              </Stat>
              <Stat label="Position" value={c.current.position === null ? '—' : String(c.current.position)}>
                <Delta current={c.current.position} prior={c.prior.position} kind="position" />
              </Stat>
            </div>
            {!c.site.last_gsc_sync_at ? (
              <p className="mt-3 text-xs text-[color:var(--text-3)]">No Google data yet. The first sync loads the last 90 days.</p>
            ) : null}
          </Link>
        ))}
      </div>

      {anchor ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PortfolioClicksChart data={series(false, (d) => d.clicks)} />
          <PortfolioImpressionsChart data={series(true, (d) => d.impressions)} />
          <PortfolioShareChart rows={share} />
        </div>
      ) : null}
    </div>
  )
}
