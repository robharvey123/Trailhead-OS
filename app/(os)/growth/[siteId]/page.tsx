import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getSeoSiteById, getSiteDashboardData } from '@/lib/db/growth'
import { createClient } from '@/lib/supabase/server'
import { Expandable } from '@/components/os/growth/FullPage'
import KeywordTable from '@/components/os/growth/KeywordTable'
import { PendingButton } from '@/components/growth/PendingButton'
import Sparkline from '@/components/os/growth/Sparkline'
import type { SeoGscDaily } from '@/lib/types'
import { syncGa4NowAction, syncGscNowAction } from '../actions'
import SiteVisitors from '@/components/os/growth/SiteVisitors'
import { getLeadsForSite, getSiteGa4 } from '@/lib/db/ga4'
import { ga4ServiceAccountEmail, ga4Windows } from '@/lib/growth/ga4'
import PageHeader from '@/components/ui/PageHeader'
import SiteSearchInsights from '@/components/os/growth/SiteSearchInsights'
import { getQueryPageRows } from '@/lib/db/search-performance'
import { getSiteFixes } from '@/lib/db/seo-fixes'
import { SearchTerms } from '@/components/os/growth/GrowthGuide'
import { AutoSeoSwitch } from '@/components/os/growth/AutoSeoSwitch'
import { setAutoSeoAction } from '../fixes/actions'
import SiteFixes from '@/components/os/growth/SiteFixes'
import ClientReportCard from '@/components/os/growth/ClientReportCard'
import SiteGoals from '@/components/os/growth/SiteGoals'
import { buildGoals, currentGoalValues, normaliseGoals } from '@/lib/growth/goals'
import { buildVisitorReport } from '@/lib/growth/client-report-visitors'
import { normaliseDaily } from '@/lib/growth/search-insights'
import { emailClientReportAction, saveGoalsAction } from './actions'

export const metadata = { title: 'Growth site' }

// Growth is slimmed to Sites (Nov 2026): one page per site with Search Console
// performance, the Growth Score and the keyword table. The keyword research,
// briefs, articles, clusters, gap, links, paid and AI-prompt workflows were
// retired along with their crons; their tables are left in place.

function windowTotals(daily: SeoGscDaily[], fromDays: number, toDays: number) {
  const from = new Date(Date.now() - fromDays * 86400_000).toISOString().slice(0, 10)
  const to = new Date(Date.now() - toDays * 86400_000).toISOString().slice(0, 10)
  const rows = daily.filter((d) => d.date > from && d.date <= to)
  const clicks = rows.reduce((sum, d) => sum + d.clicks, 0)
  const impressions = rows.reduce((sum, d) => sum + d.impressions, 0)
  const positionWeighted = rows.reduce((sum, d) => sum + (d.position ?? 0) * d.impressions, 0)
  return {
    clicks,
    impressions,
    position: impressions > 0 ? Math.round((positionWeighted / impressions) * 10) / 10 : null,
  }
}

function DeltaChip({ delta, goodWhenDown }: { delta: number | null; goodWhenDown?: boolean }) {
  if (delta === null || delta === 0) return null
  const improving = goodWhenDown ? delta < 0 : delta > 0
  return (
    <span
      className={`rounded-pill px-2 py-0.5 text-[11px] font-medium tabular-nums ${
        improving ? 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' : 'bg-[var(--red-dim)] text-[var(--red-strong)]'
      }`}
    >
      {delta > 0 ? '+' : ''}
      {Math.round(delta * 10) / 10}
    </span>
  )
}

export default async function GrowthSitePage({
  params,
  searchParams,
}: {
  params: Promise<{ siteId: string }>
  searchParams?: Promise<{ error?: string; notice?: string }>
}) {
  const { siteId } = await params
  const resolved = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const site = await getSeoSiteById(siteId, supabase)
  if (!site) notFound()
  const ga4Win = ga4Windows(new Date().toISOString().slice(0, 10))
  const [data, queryPageRows, fixes, ga4, leads, goalsRes] = await Promise.all([
    getSiteDashboardData(siteId, supabase),
    getQueryPageRows(supabase, siteId, 70).catch(() => []),
    getSiteFixes(supabase, siteId).catch(() => []),
    getSiteGa4(supabase, siteId).catch(() => ({ summary: [], breakdown: [], daily: [] })),
    getLeadsForSite(supabase, site.domain, ga4Win.current, ga4Win.prior).catch(() => null),
    supabase.from('seo_goals').select('*').eq('site_id', siteId),
  ])
  // Same sums as the client report, so the page and the PDF agree.
  const goalRows = normaliseGoals(goalsRes.data ?? [])
  const goalProgress = buildGoals(
    goalRows,
    currentGoalValues({
      gscDaily: normaliseDaily(data.daily as unknown as Array<Record<string, unknown>>),
      rows: queryPageRows,
      contacts: buildVisitorReport(ga4)?.contacts ?? null,
    })
  )
  const saveGoals = saveGoalsAction.bind(null, site.id)
  const syncAction = syncGscNowAction.bind(null, site.id)
  const ga4Action = syncGa4NowAction.bind(null, site.id)
  const sendReportAction = emailClientReportAction.bind(null, site.id)
  // Prefill the client report email with the linked CRM account's contacts.
  const { data: clientContacts } = site.client_account_id
    ? await supabase
        .from('contacts')
        .select('name, email')
        .eq('account_id', site.client_account_id)
        .not('email', 'is', null)
        .order('created_at', { ascending: true })
        .limit(3)
    : { data: [] as Array<{ name: string | null; email: string | null }> }
  const reportTo = (clientContacts ?? []).map((c) => c.email).filter(Boolean).join(', ')
  const reportFirstName = (clientContacts ?? [])[0]?.name?.trim().split(/\s+/)[0] ?? null

  const last28 = windowTotals(data.daily, 28, 0)
  const prev28 = windowTotals(data.daily, 56, 28)
  const recent = data.daily.slice(-28)
  const latestScore = data.scores[0] ?? null
  const previousScore = data.scores[1] ?? null

  const stats = [
    {
      label: 'Visits from Google · 28 days',
      value: last28.clicks.toLocaleString('en-GB'),
      delta: prev28.clicks > 0 || last28.clicks > 0 ? last28.clicks - prev28.clicks : null,
      series: recent.map((d) => d.clicks),
    },
    {
      label: 'Times shown · 28 days',
      value: last28.impressions.toLocaleString('en-GB'),
      delta: prev28.impressions > 0 || last28.impressions > 0 ? last28.impressions - prev28.impressions : null,
      series: recent.map((d) => d.impressions),
    },
    {
      label: 'Average position · 28 days',
      value: last28.position === null ? '—' : String(last28.position),
      delta: last28.position !== null && prev28.position !== null ? last28.position - prev28.position : null,
      goodWhenDown: true,
      // Inverted so "line going up" means improving (position 1 is the top).
      series: recent.map((d) => d.position).filter((p): p is number => p !== null).map((p) => -p),
    },
    {
      label: 'Growth Score',
      value: latestScore ? String(latestScore.score) : '—',
      delta: latestScore && previousScore ? latestScore.score - previousScore.score : null,
      series: [...data.scores].reverse().map((s) => s.score),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/growth/search', label: 'Growth' }}
        eyebrow="Growth"
        title={site.name}
        description={
          <>
            {site.domain}
            {site.last_gsc_sync_at
              ? ` · Google data updated ${new Date(site.last_gsc_sync_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' })}`
              : ' · no Google data yet'}
          </>
        }
        actions={
          <>
            {site.gsc_property ? (
              <form action={syncAction}>
                <PendingButton pendingLabel="Fetching from Google…">Refresh Google data</PendingButton>
              </form>
            ) : null}
            <a href="#goals" className="btn btn-secondary btn-sm">
              Goals
            </a>
            <a href="#visitors" className="btn btn-secondary btn-sm">
              Visitors
            </a>
            <Link href={`/growth/research?site=${site.id}`} className="btn btn-secondary btn-sm">
              Keywords and competitors
            </Link>
            <a href={`/api/growth/client-report/${site.id}?download=1`} className="btn btn-secondary btn-sm">
              Download PDF
            </a>
            <a href="#client-report" className="btn btn-secondary btn-sm">
              Email to client
            </a>
            <Link href={`/growth/${site.id}/settings`} className="btn btn-secondary btn-sm">
              Settings
            </Link>
          </>
        }
      />

      {site.last_gsc_error && !resolved?.error ? (
        <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">
          Google data is not updating
          {site.last_gsc_error_at ? ` since ${new Date(site.last_gsc_error_at).toLocaleString('en-GB')}` : ''}:{' '}
          {site.last_gsc_error}
        </div>
      ) : null}

      {resolved?.error ? (
        <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">
          {resolved.error}
        </div>
      ) : null}
      {resolved?.notice ? (
        <div className="rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-4 py-3 text-sm text-[color:var(--accent-strong)]">
          {resolved.notice}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="os-card p-5">
            <p className="os-label">{stat.label}</p>
            <div className="mt-2 flex items-center gap-2">
              <span className="stat-value">{stat.value}</span>
              <DeltaChip delta={stat.delta} goodWhenDown={stat.goodWhenDown} />
            </div>
            <div className="mt-3 h-[30px]">
              {stat.series.length >= 2 ? (
                <Sparkline values={stat.series} />
              ) : (
                <p className="text-xs text-[color:var(--text-3)]">History builds up over the coming days</p>
              )}
            </div>
          </div>
        ))}
      </div>

      <SiteGoals progress={goalProgress} goals={goalRows} saveAction={saveGoals} />

      <SearchTerms />

      <section className="os-card flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-[color:var(--text)]">Automatic SEO</h2>
          <p className="text-sm text-[color:var(--text-2)]">
            {site.auto_seo
              ? 'Fixes are built, tested, put live and checked for you, and undone if they break the page.'
              : 'Nothing is built or goes live on this site until you press a button.'}
          </p>
        </div>
        <AutoSeoSwitch on={Boolean(site.auto_seo)} siteName={site.name} action={setAutoSeoAction.bind(null, site.id, !site.auto_seo, `/growth/${site.id}`)} />
      </section>

      <SiteFixes fixes={fixes} />

      <SiteSearchInsights daily={data.daily} rows={queryPageRows} />

      <SiteVisitors site={site} data={ga4} leads={leads} serviceEmail={ga4ServiceAccountEmail()} refreshAction={ga4Action} />

      <ClientReportCard
        siteId={site.id}
        siteName={site.name}
        defaultTo={reportTo}
        firstName={reportFirstName}
        sendAction={sendReportAction}
      />

      {latestScore ? (
        <details className="os-card p-6">
          <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text)]">
            How the Growth Score is worked out
          </summary>
          <p className="mt-1 text-xs text-[color:var(--text-2)]">{latestScore.breakdown.summary}</p>
          <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {latestScore.breakdown.components.map((c) => (
              <li key={c.key} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[color:var(--text)]">{c.label}</span>
                  <span className="tabular-nums text-[color:var(--text-3)]">
                    {c.value === null ? 'no data' : `${Math.round(c.value * 100)}%`}
                  </span>
                </div>
                <p className="mt-0.5 text-[color:var(--text-3)]">{c.detail}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <details className="os-card p-6">
        <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text)]">
          Every search this site shows up for ({data.keywords.length})
        </summary>
        <p className="mt-1 text-xs text-[color:var(--text-3)]">The last 90 days from Google: visits, times shown and position for each search.</p>
        <Expandable title={`Every search ${site.name} shows up for`} subtitle="The last 90 days from Google." className="mt-4 pt-10">
          <KeywordTable keywords={data.keywords} clusters={data.clusters} />
        </Expandable>
      </details>
    </div>
  )
}
