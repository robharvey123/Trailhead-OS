import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Expandable } from '@/components/os/growth/FullPage'
import PageHeader from '@/components/ui/PageHeader'
import GrowthTabs from '@/components/os/growth/GrowthTabs'
import { PendingButton } from '@/components/growth/PendingButton'
import { countWaitingFixes } from '@/lib/db/seo-fixes'
import { getQueryPageRows } from '@/lib/db/search-performance'
import {
  getCompetitorKeywords,
  getCompetitorSuggestions,
  getKeywordLookups,
  getLatestSnapshots,
  getTrackedCompetitors,
  type CompetitorSnapshot,
} from '@/lib/db/research'
import { shortPath } from '@/lib/growth/search-insights'
import {
  MAX_COMPETITORS,
  STAGE_LABEL,
  buildGap,
  estimateKeywordLookupUsd,
  estimateSnapshotUsd,
  estimateSuggestUsd,
  formatCostGbp,
  gscByQuery,
  mergeWithGsc,
  nearPageOne,
  normaliseDomain,
  type FixSource,
  type Stage,
} from '@/lib/growth/research'
import {
  addCompetitorAction,
  addToFixesAction,
  checkCompetitorsAction,
  searchKeywordsAction,
  stopTrackingAction,
  suggestCompetitorsAction,
} from './actions'

export const metadata = { title: 'Growth research' }
// Lookups call DataForSEO live; a competitor check runs up to six domains at once.
export const maxDuration = 120

const int = new Intl.NumberFormat('en-GB')

type Show = 'all' | 'questions' | 'nearly'

const STAGE_CLASS: Record<Stage, string> = {
  top3: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]',
  page_one: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]',
  nearly: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
  not_yet: 'border border-[color:var(--border)] text-[color:var(--text-2)]',
  not_ranking: 'border border-[color:var(--border)] text-[color:var(--text-3)]',
}

function difficulty(kd: number | null): string {
  if (kd === null) return '—'
  if (kd < 30) return `Easy (${kd})`
  if (kd < 60) return `Medium (${kd})`
  return `Hard (${kd})`
}

function num(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : int.format(Math.round(n))
}

function StagePill({ stage, position }: { stage: Stage; position: number | null }) {
  return (
    <span className={`whitespace-nowrap rounded-chip px-2 py-0.5 text-[11px] font-medium ${STAGE_CLASS[stage]}`}>
      {STAGE_LABEL[stage]}
      {position !== null ? ` · ${position}` : ''}
    </span>
  )
}

function Banner({ kind, text }: { kind: 'notice' | 'error'; text: string }) {
  return kind === 'error' ? (
    <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">{text}</div>
  ) : (
    <div className="rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-4 py-3 text-sm text-[color:var(--accent-strong)]">{text}</div>
  )
}

function Step({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-[color:var(--text)]">
        <span className="mr-2 text-[color:var(--accent-strong)]">{n}.</span>
        {title}
      </h2>
      <p className="text-xs text-[color:var(--text-3)]">{hint}</p>
    </div>
  )
}

function Pick({ source }: { source: FixSource }) {
  return (
    <input
      type="checkbox"
      name="pick"
      value={JSON.stringify(source)}
      aria-label={`Add "${source.keyword}" to fixes`}
      className="h-4 w-4 accent-[var(--accent)]"
    />
  )
}

function ComparisonRow({ snap, prev }: { snap: CompetitorSnapshot; prev?: CompetitorSnapshot }) {
  const change = (now: number | null, before: number | null | undefined) => {
    if (now === null || before === null || before === undefined || now === before) return null
    const d = Math.round(now - before)
    return (
      <span className={`ml-1 text-[10px] ${d > 0 ? 'text-[var(--emerald-strong)]' : 'text-[var(--red-strong)]'}`}>
        {d > 0 ? '+' : ''}
        {int.format(d)}
      </span>
    )
  }
  return (
    <tr className={snap.is_own ? 'bg-[var(--accent-dim)]' : ''}>
      <td className="py-2 pr-3 font-medium text-[color:var(--text)]">
        {snap.domain}
        {snap.is_own ? <span className="ml-2 text-xs text-[color:var(--accent-strong)]">you</span> : null}
      </td>
      <td className="py-2 pr-3 tabular-nums">
        {num(snap.organic_keywords)}
        {change(snap.organic_keywords, prev?.organic_keywords)}
      </td>
      <td className="py-2 pr-3 tabular-nums">
        {num(snap.top10)}
        {change(snap.top10, prev?.top10)}
      </td>
      <td className="py-2 pr-3 tabular-nums">
        {num(snap.organic_etv)}
        {change(snap.organic_etv, prev?.organic_etv)}
      </td>
      <td className="py-2 pr-3 tabular-nums">{num(snap.referring_domains)}</td>
    </tr>
  )
}

export default async function ResearchPage({
  searchParams,
}: {
  searchParams?: Promise<{ site?: string; lookup?: string; show?: string; notice?: string; error?: string }>
}) {
  const params = searchParams ? await searchParams : {}
  const supabase = await createClient()
  const [{ data: siteRows }, waiting] = await Promise.all([
    supabase.from('seo_sites').select('id, name, domain, api_spend_month, api_spend_mtd').order('created_at', { ascending: true }),
    countWaitingFixes(supabase).catch(() => 0),
  ])
  const sites = (siteRows ?? []) as Array<{ id: string; name: string; domain: string; api_spend_month: string | null; api_spend_mtd: number | null }>
  const site = sites.find((s) => s.id === params.site) ?? sites[0]
  const show: Show = params.show === 'questions' || params.show === 'nearly' ? params.show : 'all'

  const header = (
    <PageHeader
      eyebrow="Growth"
      title="Research"
      description="Find the searches worth winning and see what competitors rank for. Tick what you want and it goes to Fixes."
      tabs={<GrowthTabs active="/growth/research" waiting={waiting} />}
    />
  )
  if (!site) {
    return (
      <div className="space-y-6">
        {header}
        <p className="text-sm text-[color:var(--text-2)]">Add a site on the Sites tab first.</p>
      </div>
    )
  }

  const [lookups, gscRows, competitors, suggestions, snapshots, compKeywords] = await Promise.all([
    getKeywordLookups(supabase, site.id, params.lookup),
    getQueryPageRows(supabase, site.id, 35).catch(() => []),
    getTrackedCompetitors(supabase, site.id),
    getCompetitorSuggestions(supabase, site.id),
    getLatestSnapshots(supabase, site.id),
    getCompetitorKeywords(supabase, site.id).catch(() => []),
  ])

  const ours = gscByQuery(gscRows)
  const near = nearPageOne(ours)
  const research = lookups.current ? mergeWithGsc(lookups.current.results, ours) : []
  const shown = research
    .filter((r) => (show === 'questions' ? r.question : show === 'nearly' ? r.stage === 'nearly' || r.stage === 'not_yet' : true))
    .slice(0, 100)
  const trackedDomains = competitors.map((c) => c.domain)
  const gap = buildGap(compKeywords, ours, trackedDomains, 100)
  const ownDomain = normaliseDomain(site.domain)
  const snapRows = [...snapshots.latest]
    .filter((s) => s.is_own || trackedDomains.includes(s.domain))
    .sort((a, b) => Number(b.is_own) - Number(a.is_own) || (b.organic_etv ?? 0) - (a.organic_etv ?? 0))
  const lastCheck = snapRows.reduce<string | null>((max, s) => (!max || s.taken_at > max ? s.taken_at : max), null)
  const spentThisMonth = site.api_spend_month === new Date().toISOString().slice(0, 7) ? Number(site.api_spend_mtd ?? 0) : 0
  const freshSuggestions = (suggestions?.results ?? []).filter(
    (s) => !trackedDomains.includes(s.domain) && s.domain !== ownDomain
  )

  const search = searchKeywordsAction.bind(null, site.id)
  const addFromResearch = addToFixesAction.bind(null, site.id, 'research')
  const addFromGap = addToFixesAction.bind(null, site.id, 'competitor_gap')
  const addComp = addCompetitorAction.bind(null, site.id)
  const suggest = suggestCompetitorsAction.bind(null, site.id)
  const check = checkCompetitorsAction.bind(null, site.id)
  const showLink = (s: Show) => `/growth/research?site=${site.id}${lookups.current ? `&lookup=${lookups.current.id}` : ''}${s === 'all' ? '' : `&show=${s}`}#keywords`

  return (
    <div className="space-y-8">
      {header}

      <nav className="flex flex-wrap items-center gap-2" aria-label="Site">
        {sites.map((s) => (
          <Link
            key={s.id}
            href={`/growth/research?site=${s.id}`}
            className={`rounded-pill border px-3 py-1.5 text-sm ${
              s.id === site.id
                ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'
            }`}
          >
            {s.name}
          </Link>
        ))}
        <span className="ml-auto text-xs text-[color:var(--text-3)]">
          Spent on research for {site.name} this month: {spentThisMonth > 0 ? formatCostGbp(spentThisMonth).replace('about ', '') : 'nothing yet'}
        </span>
      </nav>

      {params.error ? <Banner kind="error" text={params.error} /> : null}
      {params.notice ? <Banner kind="notice" text={params.notice} /> : null}

      {/* ── 1. Quick wins (free) ─────────────────────────────────────────── */}
      <section className="space-y-3">
        <Step
          n={1}
          title="Nearly on page one"
          hint="Searches where Google already shows this site at 8 to 20 in the last 28 days. A small push gets these onto page one. Free: it comes from Search Console."
        />
        {near.length === 0 ? (
          <p className="text-sm text-[color:var(--text-3)]">Nothing at 8 to 20 yet. This fills up as Google shows the site more.</p>
        ) : (
          <form action={addFromResearch} className="os-card overflow-x-auto p-4">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[color:var(--text-3)]">
                <tr>
                  <th className="w-8" />
                  <th className="py-1 pr-3 font-medium">Search</th>
                  <th className="py-1 pr-3 font-medium">Position</th>
                  <th className="py-1 pr-3 font-medium">Times shown</th>
                  <th className="py-1 pr-3 font-medium">Page Google shows</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--border)]">
                {near.map((r) => (
                  <tr key={r.keyword}>
                    <td className="py-2">
                      <Pick source={{ keyword: r.keyword, search_volume: null, keyword_difficulty: null, our_position: r.position, our_page: r.page }} />
                    </td>
                    <td className="py-2 pr-3 text-[color:var(--text)]">{r.keyword}</td>
                    <td className="py-2 pr-3 tabular-nums">{r.position}</td>
                    <td className="py-2 pr-3 tabular-nums">{int.format(r.impressions)}</td>
                    <td className="py-2 pr-3 text-xs text-[color:var(--text-2)]">{r.page ? shortPath(r.page) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3">
              <PendingButton pendingLabel="Adding…" variant="primary" className="btn-sm">
                Add ticked to Fixes
              </PendingButton>
            </div>
          </form>
        )}
      </section>

      {/* ── 2. Keyword research ──────────────────────────────────────────── */}
      <section id="keywords" className="space-y-3">
        <Step
          n={2}
          title="Find new searches"
          hint="Type what a customer would put into Google. You get monthly UK searches, how hard each is to rank for, and where this site sits today."
        />
        <form action={search} className="os-card flex flex-wrap items-end gap-3 p-4">
          <label className="min-w-[260px] flex-1">
            <span className="os-label">Search phrases, comma separated (up to 5)</span>
            <input
              name="seeds"
              required
              placeholder="e.g. job sheet app, field service software"
              defaultValue={lookups.current?.query ?? ''}
              className="os-input mt-1 w-full px-4 py-2.5 text-sm"
            />
          </label>
          <div className="flex flex-col items-start gap-1">
            <PendingButton pendingLabel="Searching…" variant="primary">
              Search
            </PendingButton>
            <span className="text-[11px] text-[color:var(--text-3)]">{formatCostGbp(estimateKeywordLookupUsd())} per phrase</span>
          </div>
        </form>

        {lookups.current ? (
          <form action={addFromResearch} className="os-card space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-[color:var(--text-2)]">
                <span className="font-medium text-[color:var(--text)]">{lookups.current.query}</span> ·{' '}
                {research.length} searches · best first
              </p>
              <div className="flex gap-1 text-xs">
                {(['all', 'nearly', 'questions'] as const).map((s) => (
                  <Link
                    key={s}
                    href={showLink(s)}
                    className={`rounded-pill border px-2.5 py-1 ${
                      show === s
                        ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                        : 'border-[color:var(--border)] text-[color:var(--text-2)]'
                    }`}
                  >
                    {s === 'all' ? 'All' : s === 'nearly' ? 'Not on page one yet' : 'Questions'}
                  </Link>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[color:var(--text-3)]">
                  <tr>
                    <th className="w-8" />
                    <th className="py-1 pr-3 font-medium">Search</th>
                    <th className="py-1 pr-3 font-medium">Searches a month</th>
                    <th className="py-1 pr-3 font-medium">How hard</th>
                    <th className="py-1 pr-3 font-medium">Where you are</th>
                    <th className="py-1 pr-3 font-medium">Cost per ad click</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color:var(--border)]">
                  {shown.map((r) => (
                    <tr key={r.keyword}>
                      <td className="py-2">
                        <Pick
                          source={{
                            keyword: r.keyword,
                            search_volume: r.search_volume,
                            keyword_difficulty: r.keyword_difficulty,
                            our_position: r.our_position,
                            our_page: r.our_page,
                          }}
                        />
                      </td>
                      <td className="py-2 pr-3 text-[color:var(--text)]">
                        {r.keyword}
                        {r.origin === 'seed' ? <span className="ml-2 text-[10px] text-[color:var(--text-3)]">you typed</span> : null}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{num(r.search_volume)}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{difficulty(r.keyword_difficulty)}</td>
                      <td className="py-2 pr-3">
                        <StagePill stage={r.stage} position={r.our_position} />
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{r.cpc !== null ? `$${r.cpc.toFixed(2)}` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {shown.length === 0 ? <p className="py-3 text-sm text-[color:var(--text-3)]">Nothing matches this filter.</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <PendingButton pendingLabel="Adding…" variant="primary" className="btn-sm">
                Add ticked to Fixes
              </PendingButton>
              <span className="text-xs text-[color:var(--text-3)]">
                If Google already shows a page for it, the fix improves that page. If not, the fix is a new page.
              </span>
            </div>
          </form>
        ) : null}

        {lookups.recent.length > 1 ? (
          <p className="text-xs text-[color:var(--text-3)]">
            Earlier searches (free to reopen):{' '}
            {lookups.recent.map((l, i) => (
              <span key={l.id}>
                {i > 0 ? ' · ' : ''}
                <Link href={`/growth/research?site=${site.id}&lookup=${l.id}#keywords`} className="underline">
                  {l.query}
                </Link>
              </span>
            ))}
          </p>
        ) : null}
      </section>

      {/* ── 3. Competitors ───────────────────────────────────────────────── */}
      <section id="competitors" className="space-y-3">
        <Step
          n={3}
          title="Competitors"
          hint={`Pick up to ${MAX_COMPETITORS} sites you compete with in Google, then press Check competitors. It rechecks by itself every Monday.`}
        />
        <div className="os-card space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {competitors.length === 0 ? (
              <span className="text-sm text-[color:var(--text-3)]">No competitors yet.</span>
            ) : (
              competitors.map((c) => (
                <form key={c.domain} action={stopTrackingAction.bind(null, site.id, c.domain)}>
                  <span className="inline-flex items-center gap-1 rounded-pill border border-[color:var(--border)] py-1 pl-3 pr-1 text-sm text-[color:var(--text)]">
                    {c.domain}
                    <button
                      type="submit"
                      aria-label={`Stop tracking ${c.domain}`}
                      className="rounded-chip px-2 text-[color:var(--text-3)] hover:text-[var(--red-strong)]"
                    >
                      ×
                    </button>
                  </span>
                </form>
              ))
            )}
          </div>

          <div className="flex flex-wrap items-end gap-3">
            {competitors.length < MAX_COMPETITORS ? (
              <form action={addComp} className="flex items-end gap-2">
                <label>
                  <span className="os-label">Add a competitor</span>
                  <input name="domain" required placeholder="joblogic.com" className="os-input mt-1 w-56 px-4 py-2 text-sm" />
                </label>
                <PendingButton pendingLabel="Adding…" className="btn-sm">
                  Add
                </PendingButton>
              </form>
            ) : null}
            <form action={suggest} className="flex flex-col items-start gap-1">
              <PendingButton pendingLabel="Looking…" className="btn-sm">
                Suggest competitors
              </PendingButton>
              <span className="text-[11px] text-[color:var(--text-3)]">{formatCostGbp(estimateSuggestUsd())}</span>
            </form>
            {competitors.length > 0 ? (
              <form action={check} className="ml-auto flex flex-col items-end gap-1">
                <PendingButton pendingLabel="Checking, about 30 seconds…" variant="primary">
                  Check competitors
                </PendingButton>
                <span className="text-[11px] text-[color:var(--text-3)]">
                  Up to {formatCostGbp(estimateSnapshotUsd(competitors.length)).replace('about ', '')}
                  {lastCheck
                    ? ` · last checked ${new Date(lastCheck).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/London' })}`
                    : ''}
                </span>
              </form>
            ) : null}
          </div>

          {freshSuggestions.length > 0 && competitors.length < MAX_COMPETITORS ? (
            <div>
              <p className="os-label">Suggested: sites that show up for the same searches</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {freshSuggestions.slice(0, 10).map((s) => (
                  <li key={s.domain}>
                    <form action={addComp}>
                      <input type="hidden" name="domain" value={s.domain} />
                      <input type="hidden" name="added_by" value="labs" />
                      <button
                        type="submit"
                        className="rounded-chip border border-dashed border-[color:var(--border)] px-3 py-1 text-sm text-[color:var(--text-2)] hover:border-[color:var(--accent)] hover:text-[color:var(--text)]"
                      >
                        + {s.domain} <span className="text-[10px] text-[color:var(--text-3)]">{int.format(s.shared_keywords)} shared</span>
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        {snapRows.length > 0 ? (
          <Expandable title="How you compare in UK Google" className="os-card overflow-x-auto p-4">
            <p className="os-label mb-2">How you compare in UK Google</p>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[color:var(--text-3)]">
                <tr>
                  <th className="py-1 pr-3 font-medium">Site</th>
                  <th className="py-1 pr-3 font-medium">Searches it shows for</th>
                  <th className="py-1 pr-3 font-medium">On page one</th>
                  <th className="py-1 pr-3 font-medium">Est. visits a month</th>
                  <th className="py-1 pr-3 font-medium">Sites linking to it</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--border)]">
                {snapRows.map((s) => (
                  <ComparisonRow key={s.domain} snap={s} prev={snapshots.previous.get(s.domain)} />
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-[color:var(--text-3)]">
              Estimates from DataForSEO, so use them to compare sites, not as exact numbers. Small figures next to a number show the change since the check before.
            </p>
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-semibold text-[color:var(--text-2)]">Their best pages</summary>
              <div className="mt-2 grid grid-cols-1 gap-4 md:grid-cols-2">
                {snapRows
                  .filter((s) => !s.is_own && s.top_pages.length > 0)
                  .map((s) => (
                    <div key={s.domain}>
                      <p className="text-xs font-medium text-[color:var(--text)]">{s.domain}</p>
                      <ol className="mt-1 space-y-0.5 text-xs text-[color:var(--text-2)]">
                        {s.top_pages.slice(0, 8).map((p) => (
                          <li key={p.url} className="flex justify-between gap-2">
                            <a href={p.url} target="_blank" rel="noreferrer" className="truncate underline">
                              {shortPath(p.url)}
                            </a>
                            <span className="shrink-0 tabular-nums text-[color:var(--text-3)]">{num(p.etv)} visits</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
              </div>
            </details>
          </Expandable>
        ) : null}
      </section>

      {/* ── 4. Gap ───────────────────────────────────────────────────────── */}
      <section id="gap" className="space-y-3">
        <Step
          n={4}
          title="Searches they win and you don't"
          hint="A competitor is on page one and this site is not. Searches more than one competitor wins come first. Free: uses the last competitor check."
        />
        {gap.length === 0 ? (
          <p className="text-sm text-[color:var(--text-3)]">
            {competitors.length === 0 ? 'Add a competitor and press Check competitors to fill this in.' : 'Press Check competitors to fill this in.'}
          </p>
        ) : (
          <form action={addFromGap} className="os-card space-y-3 overflow-x-auto p-4">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-[color:var(--text-3)]">
                <tr>
                  <th className="w-8" />
                  <th className="py-1 pr-3 font-medium">Search</th>
                  <th className="py-1 pr-3 font-medium">Searches a month</th>
                  <th className="py-1 pr-3 font-medium">How hard</th>
                  <th className="py-1 pr-3 font-medium">Who wins it</th>
                  <th className="py-1 pr-3 font-medium">Where you are</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--border)]">
                {gap.map((g) => (
                  <tr key={g.keyword}>
                    <td className="py-2">
                      <Pick
                        source={{
                          keyword: g.keyword,
                          search_volume: g.search_volume,
                          keyword_difficulty: g.keyword_difficulty,
                          our_position: g.our_position,
                          our_page: g.our_page,
                          competitors: g.competitors.map((c) => ({ domain: c.domain, position: c.position })),
                        }}
                      />
                    </td>
                    <td className="py-2 pr-3 text-[color:var(--text)]">{g.keyword}</td>
                    <td className="py-2 pr-3 tabular-nums">{num(g.search_volume)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{difficulty(g.keyword_difficulty)}</td>
                    <td className="py-2 pr-3 text-xs text-[color:var(--text-2)]">
                      {g.competitors.map((c, i) => (
                        <span key={c.domain}>
                          {i > 0 ? ', ' : ''}
                          {c.url ? (
                            <a href={c.url} target="_blank" rel="noreferrer" className="underline">
                              {c.domain}
                            </a>
                          ) : (
                            c.domain
                          )}{' '}
                          #{c.position}
                        </span>
                      ))}
                    </td>
                    <td className="py-2 pr-3">
                      <StagePill stage={g.stage} position={g.our_position} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PendingButton pendingLabel="Adding…" variant="primary" className="btn-sm">
              Add ticked to Fixes
            </PendingButton>
          </form>
        )}
      </section>
    </div>
  )
}
