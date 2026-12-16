import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import PageHeader from '@/components/ui/PageHeader'
import GrowthTabs from '@/components/os/growth/GrowthTabs'
import Sparkline from '@/components/os/growth/Sparkline'
import { Ga4Delta, Ga4SetupSteps } from '@/components/os/growth/SiteVisitors'
import { SITE_COLOURS } from '@/components/os/growth/SearchCharts'
import { countWaitingFixes } from '@/lib/db/seo-fixes'
import { getGa4Portfolio } from '@/lib/db/ga4'
import { eventLines, linesFor, totalsFor } from '@/lib/growth/ga4-insights'
import { ga4ServiceAccountEmail } from '@/lib/growth/ga4'

export const metadata = { title: 'Growth visitors' }

const int = new Intl.NumberFormat('en-GB')
const rate = (v: number | null) => (v === null ? '—' : `${Math.round(v * 1000) / 10}%`)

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

export default async function GrowthVisitorsPage() {
  const supabase = await createClient()
  const [portfolio, waiting] = await Promise.all([
    getGa4Portfolio(supabase).catch(() => null),
    countWaitingFixes(supabase).catch(() => 0),
  ])
  const serviceEmail = ga4ServiceAccountEmail()

  if (!portfolio) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Growth" title="Who visits your sites" tabs={<GrowthTabs active="/growth/visitors" waiting={waiting} />} />
        <div className="os-card p-5 text-sm text-[color:var(--text-2)]">
          Google Analytics is not set up in the database yet. Run the GA4 SQL (supabase/migrations/20261216230000_growth_ga4.sql) in Supabase.
        </div>
      </div>
    )
  }

  const cards = portfolio.sites.map((site, i) => {
    const summary = portfolio.summary.get(site.id) ?? []
    const breakdown = portfolio.breakdown.get(site.id) ?? []
    const cur = totalsFor(summary, 'current')
    const pri = totalsFor(summary, 'prior')
    const topChannel = linesFor(breakdown, 'channel', 1)[0] ?? null
    const keyEvents = eventLines(breakdown, 20).filter((e) => e.isKey)
    return {
      site,
      colour: SITE_COLOURS[i % SITE_COLOURS.length],
      linked: summary.length > 0,
      cur,
      pri,
      topChannel,
      keyEvents,
      spark: (portfolio.daily.get(site.id) ?? []).map((d) => d.sessions),
    }
  })
  const linked = cards.filter((c) => c.linked)
  const unlinked = cards.filter((c) => !c.linked)
  const window = linked[0]?.cur
  const sum = (pick: (c: (typeof cards)[number]) => number) => linked.reduce((s, c) => s + pick(c), 0)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Growth"
        title="Who visits your sites"
        description={
          window?.from && window.to
            ? `Google Analytics, ${new Date(`${window.from}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} to ${new Date(`${window.to}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}, compared with the 28 days before. Every visitor, from every source. Click a site for channels, landing pages and events.`
            : 'Google Analytics for each site: users, where they come from, what they land on and what they do. It arrives overnight once a property is linked.'
        }
        tabs={<GrowthTabs active="/growth/visitors" waiting={waiting} />}
      />

      {linked.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="os-card p-5">
            <p className="os-label">Users</p>
            <p className="mt-2 flex items-center gap-2">
              <span className="stat-value">{int.format(sum((c) => c.cur.users))}</span>
              <Ga4Delta current={sum((c) => c.cur.users)} prior={sum((c) => c.pri.users)} />
            </p>
          </div>
          <div className="os-card p-5">
            <p className="os-label">New users</p>
            <p className="mt-2 flex items-center gap-2">
              <span className="stat-value">{int.format(sum((c) => c.cur.newUsers))}</span>
              <Ga4Delta current={sum((c) => c.cur.newUsers)} prior={sum((c) => c.pri.newUsers)} />
            </p>
          </div>
          <div className="os-card p-5">
            <p className="os-label">Sessions</p>
            <p className="mt-2 flex items-center gap-2">
              <span className="stat-value">{int.format(sum((c) => c.cur.sessions))}</span>
              <Ga4Delta current={sum((c) => c.cur.sessions)} prior={sum((c) => c.pri.sessions)} />
            </p>
          </div>
          <div className="os-card p-5">
            <p className="os-label">Key events</p>
            <p className="mt-2 flex items-center gap-2">
              <span className="stat-value">{int.format(Math.round(sum((c) => c.cur.keyEvents)))}</span>
              <Ga4Delta current={sum((c) => c.cur.keyEvents)} prior={sum((c) => c.pri.keyEvents)} />
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {linked.map((c) => (
          <Link
            key={c.site.id}
            href={`/growth/${c.site.id}#visitors`}
            className="block rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-5 shadow-[var(--shadow-sm)] transition hover:border-[color:var(--border-light)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium text-[color:var(--text)]">{c.site.name}</p>
                <p className="text-xs text-[color:var(--text-3)]">
                  {c.site.domain}
                  {c.site.is_client ? ' · client' : ''}
                </p>
              </div>
              <div className="h-[30px]">{c.spark.length >= 2 ? <Sparkline values={c.spark} stroke={c.colour} /> : null}</div>
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2">
              <Stat label="Users" value={int.format(c.cur.users)}>
                <Ga4Delta current={c.cur.users} prior={c.pri.users} />
              </Stat>
              <Stat label="Sessions" value={int.format(c.cur.sessions)}>
                <Ga4Delta current={c.cur.sessions} prior={c.pri.sessions} />
              </Stat>
              <Stat label="Engaged" value={rate(c.cur.engagementRate)}>
                <Ga4Delta current={c.cur.engagementRate} prior={c.pri.engagementRate} points />
              </Stat>
              <Stat label="Key events" value={int.format(Math.round(c.cur.keyEvents))}>
                <Ga4Delta current={c.cur.keyEvents} prior={c.pri.keyEvents} />
              </Stat>
            </div>
            <p className="mt-3 text-xs text-[color:var(--text-3)]">
              {c.topChannel && c.cur.sessions > 0
                ? `Most visits from ${c.topChannel.key} (${Math.round((c.topChannel.sessions / c.cur.sessions) * 100)}%). `
                : ''}
              {c.keyEvents.length > 0
                ? `Key events: ${c.keyEvents.map((e) => `${e.name} ${int.format(e.count)}`).join(', ')}.`
                : 'No key events marked in GA4 yet.'}
            </p>
            {c.site.last_ga4_error ? <p className="mt-2 text-xs text-[var(--red-strong)]">Not updating: {c.site.last_ga4_error}</p> : null}
          </Link>
        ))}
      </div>

      {unlinked.length > 0 ? (
        <div className="os-card p-5">
          <p className="text-sm font-semibold text-[color:var(--text)]">Not linked to Google Analytics yet</p>
          <ul className="mt-2 space-y-1 text-sm">
            {unlinked.map((c) => (
              <li key={c.site.id} className="text-[color:var(--text-2)]">
                <Link href={`/growth/${c.site.id}#visitors`} className="text-[color:var(--accent-strong)] hover:underline">
                  {c.site.name}
                </Link>{' '}
                <span className="text-xs text-[color:var(--text-3)]">
                  {c.site.domain}
                  {c.site.ga4_property_id ? ` · property ${c.site.ga4_property_id}, waiting for the first sync` : ''}
                  {c.site.last_ga4_error ? ` · ${c.site.last_ga4_error}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <Ga4SetupSteps serviceEmail={serviceEmail} domain="each site" />
        </div>
      ) : null}
    </div>
  )
}
