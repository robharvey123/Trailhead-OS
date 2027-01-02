import { after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { syncFixPrStatuses } from '@/lib/growth/fix-pr-status'
import { LiveFixes } from '@/components/os/growth/LiveFixes'
import { getSeoFixes, MAX_FIXES_PER_RUN, nextFixPerSite, waitsOnRob, type SeoFix, type SeoFixStatus } from '@/lib/db/seo-fixes'
import { jobRunning, notIndexed } from '@/lib/growth/autopilot/jobs'
import type { Outcome } from '@/lib/growth/autopilot/outcome'
import { parseBlogChange } from '@/lib/growth/autopilot/rules'
import { getAgentStatus } from '@/lib/agents/service'
import { SEO_AGENT_SLUG, standingStill } from '@/lib/growth/autopilot/agent'
import AutoSeoPanel from '@/components/os/growth/AutoSeoPanel'
import { getSeoSites } from '@/lib/db/growth'
import { PendingButton } from '@/components/growth/PendingButton'
import PageHeader from '@/components/ui/PageHeader'
import { fixRoutineConfigured } from '@/lib/growth/fix-routine'
import {
  buildAllQueuedAction,
  buildSelectedFixesAction,
  buildSeoFixNowAction,
  markSeoFixDoneAction,
  mergeSeoFixAction,
  publishBlogFixAction,
  reopenSeoFixAction,
  skipSeoFixAction,
} from './actions'
import { BUILD_FORM_ID, BuildSelectedBar } from '@/components/os/growth/BuildSelectedBar'
import GrowthTabs from '@/components/os/growth/GrowthTabs'
import { HowGrowthWorks } from '@/components/os/growth/GrowthGuide'
import { AskGoogleCard, CheckingList } from '@/components/os/growth/CheckCards'
import { MergeButton } from '@/components/os/growth/MergeButton'
import { prReviewInfo, type PrReviewInfo } from '@/lib/growth/fix-merge'
import { SiteTickAll } from '@/components/os/growth/SiteTickAll'
import { describeFix, type FixFact } from '@/lib/growth/fix-display'

export const metadata = { title: 'Growth fixes' }

const STATUS_LABEL: Record<SeoFixStatus, string> = {
  open: 'To build',
  building: 'Being built',
  pr_open: 'Ready to review',
  needs_rob: 'Needs you',
  merged: 'Live',
  closed: 'Rejected',
  skipped: 'Skipped',
  reverted: 'Undone',
}

const STATUS_CLASS: Record<SeoFixStatus, string> = {
  open: 'border-[color:var(--border)] text-[color:var(--text-2)]',
  building: 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
  pr_open: 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
  needs_rob: 'border-[var(--red)]/40 bg-[var(--red-dim)] text-[var(--red-strong)]',
  merged: 'border-transparent bg-[var(--emerald-dim)] text-[var(--emerald-strong)]',
  closed: 'border-[color:var(--border)] text-[color:var(--text-3)]',
  skipped: 'border-[color:var(--border)] text-[color:var(--text-3)]',
  reverted: 'border-transparent bg-[var(--amber-dim)] text-[var(--amber-strong)]',
}

const FACT_CLASS: Record<FixFact['tone'], string> = {
  good: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]',
  neutral: 'bg-[var(--surface-2)] text-[color:var(--text-2)]',
  warn: 'bg-[var(--amber-dim)] text-[var(--amber-strong)]',
}

const OUTCOME: Partial<Record<Outcome, { label: string; className: string }>> = {
  improved: { label: 'Helped', className: 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' },
  no_change: { label: 'No difference', className: 'bg-[var(--surface-2)] text-[color:var(--text-2)]' },
  worse: { label: 'Hurt', className: 'bg-[var(--red-dim)] text-[var(--red-strong)]' },
  no_data: { label: 'Too few searches to tell', className: 'bg-[var(--surface-2)] text-[color:var(--text-3)]' },
}

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function StatusPill({ status }: { status: SeoFixStatus }) {
  return (
    <span className={`shrink-0 rounded-chip border px-2.5 py-0.5 text-xs font-medium ${STATUS_CLASS[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  )
}

/** Kind of change, the plain-English "what it should do", and the numbers behind it. */
function FixSummary({ fix, showSite = false }: { fix: SeoFix; showSite?: boolean }) {
  const d = describeFix(fix)
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="rounded-chip border border-[color:var(--accent)]/40 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--accent-strong)]">
          {d.kindLabel}
        </span>
        {showSite ? <span className="text-xs font-medium text-[color:var(--text-2)]">{fix.site?.name ?? 'Unknown site'}</span> : null}
        {fix.target && fix.target !== 'new page' ? <span className="truncate font-mono text-xs text-[color:var(--text-3)]">{fix.target}</span> : null}
      </div>
      <p className="mt-1.5 font-medium leading-snug text-[color:var(--text)]">{fix.title}</p>
      <p className="mt-1 text-sm text-[color:var(--text-2)]">{d.impact}</p>
      {d.facts.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {d.facts.map((f) => (
            <span key={f.label} className={`rounded-chip px-2 py-0.5 text-xs font-medium ${FACT_CLASS[f.tone]}`}>
              {f.label}
            </span>
          ))}
        </div>
      ) : null}
      <details className="group mt-2 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-[color:var(--text-3)] hover:text-[color:var(--text-2)]">
          What changes and why
        </summary>
        <div className="mt-2 space-y-1.5 rounded-card bg-[var(--surface)] p-3">
          <p className="text-[color:var(--text)]">{fix.detail}</p>
          {fix.evidence ? (
            <p className="text-xs text-[color:var(--text-2)]">
              <span className="font-semibold">From the data:</span> {fix.evidence}
            </p>
          ) : null}
          <p className="text-xs text-[color:var(--text-3)]">
            Priority #{fix.rank} in the {shortDate(fix.report_date)} report
          </p>
        </div>
      </details>
    </div>
  )
}

/** The exact wording a blog edit changes, before and after. */
function BlogEdit({ change }: { change: NonNullable<ReturnType<typeof parseBlogChange>> }) {
  const rows = [
    ...(change.set.title ? [{ was: 'New title', now: change.set.title }] : []),
    ...(change.set.excerpt ? [{ was: 'New summary', now: change.set.excerpt }] : []),
    ...change.replace.map((r) => ({ was: r.find, now: r.with })),
  ]
  return (
    <dl className="mt-3 space-y-2 rounded-card bg-[var(--surface)] p-3 text-sm">
      {rows.map((r, i) => (
        <div key={i}>
          <dt className="whitespace-pre-wrap text-xs text-[color:var(--text-3)]">{r.was}</dt>
          <dd className="whitespace-pre-wrap text-[color:var(--text)]">{r.now}</dd>
        </div>
      ))}
    </dl>
  )
}

/** A fix waiting on Rob: a PR to review, or a job only he can do. */
function ReviewCard({ fix, info }: { fix: SeoFix; info: PrReviewInfo | null }) {
  const skip = skipSeoFixAction.bind(null, fix.id)
  const done = markSeoFixDoneAction.bind(null, fix.id)
  const merge = mergeSeoFixAction.bind(null, fix.id)
  const canMerge = Boolean(info && !info.blocker)
  const blog = fix.status === 'pr_open' && !fix.pr_url ? parseBlogChange(fix.content_change) : null
  const publish = publishBlogFixAction.bind(null, fix.id)
  return (
    <li className="os-card border-l-4 border-l-[color:var(--accent)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <FixSummary fix={fix} showSite />
        <StatusPill status={fix.status} />
      </div>
      {fix.hold_reason ? (
        <p className="mt-3 rounded-card bg-[var(--amber-dim)] px-3 py-2 text-sm text-[color:var(--text)]">
          <span className="font-semibold">Why it waited for you:</span> {fix.hold_reason}
        </p>
      ) : null}
      {blog ? <BlogEdit change={blog} /> : null}
      {fix.note ? (
        <p className="mt-3 rounded-card bg-[var(--amber-dim)] px-3 py-2 text-sm text-[color:var(--text)]">
          <span className="font-semibold">Note:</span> {fix.note}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {fix.status === 'pr_open' && fix.pr_url ? (
          <>
            <ol className="w-full space-y-1 text-xs text-[color:var(--text-2)]">
              <li>
                <span className="font-semibold text-[color:var(--text)]">1.</span> Check the change: open the PR
                {info?.previewUrl ? ', and the preview to see it on the site' : ''}.
              </li>
              <li>
                <span className="font-semibold text-[color:var(--text)]">2.</span>{' '}
                {canMerge ? 'Happy? Press Merge and it goes live. Not happy? Close the PR on GitHub.' : 'Merge it on GitHub to go live, or close it to reject.'}
              </li>
            </ol>
            <a href={fix.pr_url} target="_blank" rel="noreferrer" className={canMerge ? 'btn btn-ghost' : 'btn btn-primary'}>
              Review PR{fix.pr_number ? ` #${fix.pr_number}` : ''}
            </a>
            {info?.previewUrl ? (
              <a href={info.previewUrl} target="_blank" rel="noreferrer" className="btn btn-ghost">
                Open preview
              </a>
            ) : null}
            {canMerge && info ? (
              <MergeButton action={merge} sha={info.headSha} prNumber={fix.pr_number} siteName={fix.site?.name ?? 'the site'} base={info.base} />
            ) : null}
            {info?.blocker ? (
              <p className="w-full rounded-card bg-[var(--red-dim)] px-3 py-2 text-sm text-[var(--red-strong)]">{info.blocker}</p>
            ) : null}
          </>
        ) : null}
        {blog ? (
          <>
            <form action={publish}>
              <PendingButton variant="primary" pendingLabel="Publishing…">Publish</PendingButton>
            </form>
            <form action={skip}>
              <PendingButton pendingLabel="Skipping…">Skip</PendingButton>
            </form>
          </>
        ) : null}
        {fix.status === 'needs_rob' ? (
          <>
            <form action={done}>
              <PendingButton variant="primary" pendingLabel="Saving…">I&apos;ve done it</PendingButton>
            </form>
            <form action={skip}>
              <PendingButton pendingLabel="Skipping…">Skip</PendingButton>
            </form>
            <span className="text-xs text-[color:var(--text-3)]">Not a code change. Do what it says, then tick it off.</span>
          </>
        ) : null}
      </div>
    </li>
  )
}

/** A queued fix in its site group: tick box, summary, Build now and Skip. */
function QueueRow({ fix, canBuild }: { fix: SeoFix; canBuild: boolean }) {
  const skip = skipSeoFixAction.bind(null, fix.id)
  const build = buildSeoFixNowAction.bind(null, fix.id)
  const selectable = canBuild && Boolean(fix.site?.repo)
  return (
    <li className="flex gap-3 px-5 py-4">
      {selectable ? (
        <input
          type="checkbox"
          name="ids"
          value={fix.id}
          form={BUILD_FORM_ID}
          data-site={fix.site_id}
          aria-label={`Tick to build: ${fix.title}`}
          className="mt-1 h-5 w-5 shrink-0 cursor-pointer accent-[var(--accent)]"
        />
      ) : (
        <span className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <FixSummary fix={fix} />
          {fix.not_before ? <p className="mt-2 text-xs text-[color:var(--text-3)]">Planned for {shortDate(fix.not_before)}. Automatic SEO leaves it until then.</p> : null}
          {fix.requested_at ? (
            <p className="mt-2 text-xs text-[color:var(--accent-strong)]">
              Build requested {new Date(fix.requested_at).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'short', timeStyle: 'short' })}
              {fix.run_url ? (
                <>
                  {' · '}
                  <a href={fix.run_url} target="_blank" rel="noreferrer" className="underline">
                    watch it run
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {selectable ? (
            <form action={build}>
              <PendingButton pendingLabel="Starting…" className="btn-sm">
                {fix.requested_at ? 'Build again' : 'Build now'}
              </PendingButton>
            </form>
          ) : null}
          <form action={skip}>
            <PendingButton pendingLabel="Skipping…" className="btn-sm">
              Skip
            </PendingButton>
          </form>
        </div>
      </div>
    </li>
  )
}

/** A finished fix: one line, with its PR and, if skipped, Queue again. */
function DoneRow({ fix }: { fix: SeoFix }) {
  const outcome = fix.outcome ? OUTCOME[fix.outcome] : undefined
  const reopen = reopenSeoFixAction.bind(null, fix.id)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm">
      <StatusPill status={fix.status} />
      <span className="text-xs font-medium text-[color:var(--text-2)]">{fix.site?.name ?? 'Unknown site'}</span>
      <span className="min-w-0 flex-1 truncate text-[color:var(--text)]">{fix.title}</span>
      {outcome ? (
        <span title={fix.outcome_detail ?? undefined} className={`rounded-chip px-2 py-0.5 text-xs font-medium ${outcome.className}`}>
          {outcome.label}
          {fix.outcome_final ? '' : ' so far'}
        </span>
      ) : null}
      {fix.pr_url ? (
        <a href={fix.pr_url} target="_blank" rel="noreferrer" className="text-xs text-[color:var(--accent-strong)] underline">
          PR{fix.pr_number ? ` #${fix.pr_number}` : ''}
        </a>
      ) : null}
      {fix.status === 'skipped' ? (
        <form action={reopen}>
          <PendingButton pendingLabel="Queuing…" className="btn-sm">
            Queue again
          </PendingButton>
        </form>
      ) : null}
      {outcome && fix.outcome_detail ? <p className="w-full text-xs text-[color:var(--text-3)]">{fix.outcome_detail}</p> : null}
      {fix.status === 'reverted' && fix.note ? <p className="w-full text-xs text-[color:var(--text-3)]">{fix.note}</p> : null}
    </li>
  )
}

function SectionHead({ id, step, title, count, children }: { id: string; step?: number; title: string; count: number; children?: React.ReactNode }) {
  return (
    <div id={id} className="scroll-mt-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-[color:var(--text)]">
        {step ? (
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-dim)] text-xs font-semibold text-[color:var(--accent-strong)]">
            {step}
          </span>
        ) : null}
        {title}
        <span className="text-sm font-normal text-[color:var(--text-3)]">{count}</span>
      </h2>
      {children ? <p className="mt-0.5 text-sm text-[color:var(--text-2)]">{children}</p> : null}
    </div>
  )
}

export default async function SeoFixesPage({
  searchParams,
}: {
  searchParams?: Promise<{ notice?: string; error?: string }>
}) {
  const resolved = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const [fixes, allSites, seoAgent] = await Promise.all([
    getSeoFixes(supabase).catch(() => []),
    getSeoSites(supabase).catch(() => []),
    getAgentStatus(supabase, SEO_AGENT_SLUG).catch(() => null),
  ])
  // Ask GitHub about fixes still waiting as PRs once the page is sent. A merge
  // it finds updates seo_fixes, and LiveFixes re-renders the page by itself.
  if (fixes.some((f) => f.status === 'pr_open' && f.pr_url)) {
    after(() => syncFixPrStatuses(supabaseService))
  }
  const canBuild = fixRoutineConfigured()
  const buildable = nextFixPerSite(fixes).length

  const by = (statuses: SeoFixStatus[]) => fixes.filter((f) => statuses.includes(f.status))
  const review = fixes.filter(waitsOnRob)
  // Given back after two weeks: one card for all of them. The rest get a card each.
  const askGoogle = review.filter((f) => notIndexed(f.auto_job).length > 0)
  const reviewCards = review.filter((f) => !askGoogle.includes(f))
  const checking = by(['needs_rob']).filter((f) => jobRunning(f.auto_job))
  const building = by(['building'])
  // Tested and about to go live by themselves, or live and being checked.
  const going = fixes.filter((f) => (f.status === 'pr_open' && !waitsOnRob(f)) || ['deploying', 'reverting'].includes(f.auto_state ?? ''))
  const queued = by(['open'])
  const finished = by(['merged', 'closed', 'skipped', 'reverted']).filter((f) => !going.includes(f))
  const live = finished.filter((f) => f.status === 'merged').length
  // Ask GitHub about each PR waiting for review (up to 10), for the preview
  // link and whether Merge can be offered. Never blocks the page on failure.
  const reviewInfo = new Map(
    await Promise.all(
      review
        .filter((f) => f.status === 'pr_open' && f.pr_url)
        .slice(0, 10)
        .map(async (f) => [f.id, await prReviewInfo(f.pr_url)] as const)
    )
  )

  // Queued fixes grouped by site, biggest backlog first, fixes in priority order.
  const siteGroups = new Map<string, { id: string; name: string; domain: string; hasRepo: boolean; fixes: SeoFix[] }>()
  for (const f of queued) {
    const g = siteGroups.get(f.site_id) ?? { id: f.site_id, name: f.site?.name ?? 'Unknown site', domain: f.site?.domain ?? '', hasRepo: Boolean(f.site?.repo), fixes: [] }
    g.fixes.push(f)
    siteGroups.set(f.site_id, g)
  }
  const sites = [...siteGroups.values()]
    .map((g) => ({ ...g, fixes: g.fixes.sort((a, b) => b.report_date.localeCompare(a.report_date) || a.rank - b.rank) }))
    .sort((a, b) => b.fixes.length - a.fixes.length || a.name.localeCompare(b.name))

  const pipeline = [
    { href: '#to-build', step: 1, label: 'To build', value: queued.length, hint: 'Built by themselves where automatic SEO is on' },
    { href: '#being-built', step: 2, label: 'Being built or going live', value: building.length + going.length, hint: 'Claude Code is on it' },
    { href: '#your-review', step: 3, label: 'Your review', value: review.length, hint: review.length > 0 ? 'Waiting on you' : 'Nothing waiting', alert: review.length > 0 },
    { href: '#finished', step: 4, label: 'Live on the site', value: live, hint: 'Merged and done' },
  ]

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Growth"
        title="Fixes"
        description="Changes that should lift each site in Google. Where automatic SEO is on they go live by themselves. Everywhere else, nothing goes live until you merge."
        tabs={<GrowthTabs active="/growth/fixes" waiting={review.length} />}
        actions={
          canBuild && buildable > 0 ? (
            <form action={buildAllQueuedAction}>
              <PendingButton pendingLabel="Starting…">Build the top fix for each site ({buildable})</PendingButton>
            </form>
          ) : null
        }
      />
      {resolved?.notice ? (
        <div className="rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-4 py-3 text-sm text-[color:var(--accent-strong)]">
          {resolved.notice}
        </div>
      ) : null}
      {resolved?.error ? (
        <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">
          {resolved.error}
        </div>
      ) : null}

      <div className="space-y-3">
        <ol className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {pipeline.map((p) => (
            <li key={p.label}>
              <a
                href={p.href}
                className={`block h-full rounded-card border p-4 transition hover:border-[color:var(--border-light)] ${
                  p.alert ? 'border-[color:var(--accent)] bg-[var(--accent-dim)]' : 'border-[color:var(--border)] bg-[var(--bg)]'
                }`}
              >
                <p className="flex items-center gap-2 text-xs font-semibold text-[color:var(--text-2)]">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--surface-2)] text-[11px] text-[color:var(--text)]">{p.step}</span>
                  {p.label}
                </p>
                <p className={`stat-value mt-2 ${p.alert ? 'text-[color:var(--accent-strong)]' : 'text-[color:var(--text)]'}`}>{p.value}</p>
                <p className="mt-1 text-xs text-[color:var(--text-3)]">{p.hint}</p>
              </a>
            </li>
          ))}
        </ol>
        <LiveFixes />
      </div>

      <AutoSeoPanel sites={allSites.filter((s) => s.gsc_property)} returnTo="/growth/fixes" stopped={seoAgent ? standingStill(seoAgent) : null} />

      {!canBuild ? (
        <div className="rounded-card border border-[color:var(--border)] px-4 py-3 text-sm text-[color:var(--text-2)]">
          Build now is off until the fix builder is connected: add SEO_FIX_ROUTINE_ID and SEO_FIX_ROUTINE_TOKEN in Vercel.
        </div>
      ) : null}

      {review.length > 0 ? (
        <section className="space-y-3">
          <SectionHead id="your-review" title="Your review" count={review.length}>
            These are waiting on you and stay off the site until you decide.
          </SectionHead>
          <ul className="space-y-3">
            {askGoogle.length > 0 ? <AskGoogleCard fixes={askGoogle} /> : null}
            {reviewCards.map((fix) => (
              <ReviewCard key={fix.id} fix={fix} info={reviewInfo.get(fix.id) ?? null} />
            ))}
          </ul>
        </section>
      ) : (
        <div id="your-review" className="scroll-mt-4 rounded-card border border-dashed border-[color:var(--border)] px-4 py-3 text-sm text-[color:var(--text-2)]">
          <span className="font-semibold text-[color:var(--text)]">Nothing to review.</span> Anything that needs you appears here by itself.
        </div>
      )}

      {checking.length > 0 ? (
        <section className="space-y-3">
          <SectionHead id="checking" title="Checking by itself" count={checking.length}>
            Nothing for you to do. Each is checked once a day and only comes to you if it gets stuck.
          </SectionHead>
          <CheckingList fixes={checking} />
        </section>
      ) : null}

      {building.length > 0 ? (
        <section className="space-y-3">
          <SectionHead id="being-built" title="Being built" count={building.length}>
            Claude Code is making and testing these now.
          </SectionHead>
          <ul className="os-card divide-y divide-[color:var(--border)] p-0">
            {building.map((fix) => (
              <li key={fix.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--accent)]" aria-hidden="true" />
                <span className="text-xs font-medium text-[color:var(--text-2)]">{fix.site?.name}</span>
                <span className="min-w-0 flex-1 truncate text-[color:var(--text)]">{fix.title}</span>
                {fix.run_url ? (
                  <a href={fix.run_url} target="_blank" rel="noreferrer" className="text-xs text-[color:var(--accent-strong)] underline">
                    watch it run
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <span id="being-built" />
      )}

      {going.length > 0 ? (
        <section className="space-y-3">
          <SectionHead id="going-live" title="Going live" count={going.length}>
            One change per site at a time. Each page is checked once it is live, and the change is undone if the page breaks.
          </SectionHead>
          <ul className="os-card divide-y divide-[color:var(--border)] p-0">
            {going.map((fix) => (
              <li key={fix.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="text-xs font-medium text-[color:var(--text-2)]">{fix.site?.name}</span>
                <span className="min-w-0 flex-1 truncate text-[color:var(--text)]">{fix.title}</span>
                <span className="text-xs text-[color:var(--text-3)]">
                  {fix.auto_state === 'deploying' ? 'Checking the live page' : fix.auto_state === 'reverting' ? 'Being undone' : 'Waiting its turn'}
                </span>
                {fix.pr_url ? (
                  <a href={fix.pr_url} target="_blank" rel="noreferrer" className="text-xs text-[color:var(--accent-strong)] underline">
                    PR{fix.pr_number ? ` #${fix.pr_number}` : ''}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <SectionHead id="to-build" title="To build" count={queued.length}>
          Sites with automatic SEO on work through their list by themselves. For the others, tick as many as you like and press Build: each becomes its own PR.
        </SectionHead>
        {canBuild && queued.length > 0 ? <BuildSelectedBar action={buildSelectedFixesAction} max={MAX_FIXES_PER_RUN} /> : null}
        {sites.length === 0 ? (
          <p className="text-sm text-[color:var(--text-3)]">Nothing queued. The daily report adds new fixes at 07:41.</p>
        ) : (
          <div className="space-y-4">
            {sites.map((site) => (
              <details key={site.id} open className="os-card group overflow-hidden p-0">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 border-b border-[color:var(--border)] bg-[var(--surface)] px-5 py-3 [&::-webkit-details-marker]:hidden">
                  <span className="text-[color:var(--text-3)] transition group-open:rotate-90" aria-hidden="true">▸</span>
                  <span className="font-semibold text-[color:var(--text)]">{site.name}</span>
                  <span className="text-xs text-[color:var(--text-3)]">{site.domain}</span>
                  <span className="rounded-chip bg-[var(--surface-2)] px-2 py-0.5 text-xs font-medium text-[color:var(--text-2)]">
                    {site.fixes.length} to build
                  </span>
                  {!site.hasRepo ? <span className="text-xs text-[var(--amber-strong)]">No repo set, so these can only be skipped</span> : null}
                  {canBuild && site.hasRepo && site.fixes.length > 1 ? (
                    <span className="ml-auto">
                      <SiteTickAll siteId={site.id} count={site.fixes.length} />
                    </span>
                  ) : null}
                </summary>
                <ul className="divide-y divide-[color:var(--border)]">
                  {site.fixes.map((fix) => (
                    <QueueRow key={fix.id} fix={fix} canBuild={canBuild} />
                  ))}
                </ul>
              </details>
            ))}
          </div>
        )}
      </section>

      <details id="finished" className="scroll-mt-4 space-y-3">
        <summary className="cursor-pointer">
          <h2 className="inline text-lg font-semibold text-[color:var(--text)]">
            Finished <span className="text-sm font-normal text-[color:var(--text-3)]">{finished.length}</span>
          </h2>
          <span className="ml-2 text-sm text-[color:var(--text-2)]">
            {live} live · {finished.filter((f) => f.status === 'closed').length} rejected · {finished.filter((f) => f.status === 'skipped').length} skipped
          </span>
        </summary>
        {finished.length === 0 ? (
          <p className="mt-3 text-sm text-[color:var(--text-3)]">Nothing finished yet.</p>
        ) : (
          <ul className="os-card mt-3 divide-y divide-[color:var(--border)] p-0">
            {finished.map((fix) => (
              <DoneRow key={fix.id} fix={fix} />
            ))}
          </ul>
        )}
      </details>

      <HowGrowthWorks />
    </div>
  )
}
