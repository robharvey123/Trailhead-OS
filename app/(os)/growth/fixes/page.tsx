import { after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { syncFixPrStatuses } from '@/lib/growth/fix-pr-status'
import { LiveFixes } from '@/components/os/growth/LiveFixes'
import { getSeoFixes, MAX_FIXES_PER_RUN, nextFixPerSite, type SeoFix, type SeoFixStatus } from '@/lib/db/seo-fixes'
import { PendingButton } from '@/components/growth/PendingButton'
import PageHeader from '@/components/ui/PageHeader'
import { fixRoutineConfigured } from '@/lib/growth/fix-routine'
import {
  buildAllQueuedAction,
  buildSelectedFixesAction,
  buildSeoFixNowAction,
  markSeoFixDoneAction,
  reopenSeoFixAction,
  skipSeoFixAction,
} from './actions'
import { BUILD_FORM_ID, BuildSelectedBar } from '@/components/os/growth/BuildSelectedBar'
import GrowthTabs from '@/components/os/growth/GrowthTabs'
import { HowGrowthWorks } from '@/components/os/growth/GrowthGuide'

export const metadata = { title: 'Growth fixes' }

const STATUS_LABEL: Record<SeoFixStatus, string> = {
  open: 'Up next',
  building: 'Being built',
  pr_open: 'Ready to review',
  needs_rob: 'Needs you',
  merged: 'Done',
  closed: 'Rejected',
  skipped: 'Skipped',
}

/** One plain sentence per status: what happens next and who does it. */
const NEXT_STEP: Record<SeoFixStatus, string> = {
  open: 'Claude Code builds this at 08:52, or press Build now. Tick several to build them together.',
  building: 'Claude Code is making the change now. The PR appears here when it is ready.',
  pr_open: 'Open the PR and check the change. Merge it to go live, or close it to reject.',
  needs_rob: 'This one is not a code change. The note says what to do, then press Done.',
  merged: 'Done. The daily report checks whether the numbers move.',
  closed: 'The PR was closed, so nothing changed on the site.',
  skipped: 'You skipped this. Queue it again if you change your mind.',
}

const STATUS_CLASS: Record<SeoFixStatus, string> = {
  open: 'border-[color:var(--border)] text-[color:var(--text-2)]',
  building: 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
  pr_open: 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]',
  needs_rob: 'border-[var(--red)]/40 bg-[var(--red-dim)] text-[var(--red-strong)]',
  merged: 'border-transparent bg-[var(--emerald-dim)] text-[var(--emerald-strong)]',
  closed: 'border-[color:var(--border)] text-[color:var(--text-3)]',
  skipped: 'border-[color:var(--border)] text-[color:var(--text-3)]',
}

const GROUPS: Array<{ title: string; description: string; statuses: SeoFixStatus[]; collapsed?: boolean }> = [
  { title: 'Your turn', description: 'Changes ready for you to check, and jobs only you can do.', statuses: ['pr_open', 'needs_rob'] },
  { title: 'Up next', description: 'Each morning at 08:52 Claude Code builds one per site, most valuable first. To catch a site up, tick as many as you like and press Build: each becomes its own PR.', statuses: ['building', 'open'] },
  { title: 'Done', description: 'Merged, done by hand, rejected or skipped.', statuses: ['merged', 'closed', 'skipped'], collapsed: true },
]

function FixRow({ fix, canBuild }: { fix: SeoFix; canBuild: boolean }) {
  const skip = skipSeoFixAction.bind(null, fix.id)
  const reopen = reopenSeoFixAction.bind(null, fix.id)
  const build = buildSeoFixNowAction.bind(null, fix.id)
  const done = markSeoFixDoneAction.bind(null, fix.id)
  const requested = fix.status === 'open' && fix.requested_at
  const selectable = fix.status === 'open' && canBuild && Boolean(fix.site?.repo)
  return (
    <li className="os-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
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
          ) : null}
          <div className="min-w-0">
          <p className="text-xs text-[color:var(--text-3)]">
            {fix.site?.name ?? 'Unknown site'} · #{fix.rank} from{' '}
            {new Date(`${fix.report_date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
            {fix.target ? ` · ${fix.target}` : ''}
          </p>
          <p className="mt-1 font-medium text-[color:var(--text)]">{fix.title}</p>
          </div>
        </div>
        <span className={`shrink-0 rounded-pill border px-3 py-1 text-xs font-medium ${STATUS_CLASS[fix.status]}`}>
          {STATUS_LABEL[fix.status]}
        </span>
      </div>
      <p className="mt-2 text-sm text-[color:var(--text-2)]">{fix.detail}</p>
      {fix.evidence ? (
        <p className="mt-1 text-xs text-[color:var(--text-3)]">
          <span className="font-semibold">Why:</span> {fix.evidence}
        </p>
      ) : null}
      {fix.note ? (
        <p className="mt-2 text-sm text-[color:var(--text)]">
          <span className="font-semibold">Note:</span> {fix.note}
        </p>
      ) : null}
      <p className="mt-3 text-xs font-medium text-[color:var(--text-2)]">Next: {NEXT_STEP[fix.status]}</p>
      {requested ? (
        <p className="mt-2 text-xs text-[color:var(--accent-strong)]">
          Build requested {new Date(fix.requested_at as string).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'short', timeStyle: 'short' })}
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
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {fix.pr_url ? (
          <a href={fix.pr_url} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">
            Review PR{fix.pr_number ? ` #${fix.pr_number}` : ''}
          </a>
        ) : null}
        {fix.status === 'open' && canBuild && fix.site?.repo ? (
          <form action={build}>
            <PendingButton pendingLabel="Starting…">{requested ? 'Build again' : 'Build now'}</PendingButton>
          </form>
        ) : null}
        {fix.status === 'needs_rob' ? (
          <form action={done}>
            <PendingButton pendingLabel="Saving…">Done</PendingButton>
          </form>
        ) : null}
        {fix.status === 'open' || fix.status === 'needs_rob' ? (
          <form action={skip}>
            <PendingButton pendingLabel="Skipping…">Skip</PendingButton>
          </form>
        ) : null}
        {fix.status === 'skipped' ? (
          <form action={reopen}>
            <PendingButton pendingLabel="Queuing…">Queue again</PendingButton>
          </form>
        ) : null}
      </div>
    </li>
  )
}

export default async function SeoFixesPage({
  searchParams,
}: {
  searchParams?: Promise<{ notice?: string; error?: string }>
}) {
  const resolved = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const fixes = await getSeoFixes(supabase).catch(() => [])
  // Ask GitHub about fixes still waiting as PRs once the page is sent. A merge
  // it finds updates seo_fixes, and LiveFixes re-renders the page by itself.
  if (fixes.some((f) => f.status === 'pr_open' && f.pr_url)) {
    after(() => syncFixPrStatuses(supabaseService))
  }
  const canBuild = fixRoutineConfigured()
  const buildable = nextFixPerSite(fixes).length
  const selectableBySite = new Map<string, { id: string; name: string; count: number }>()
  for (const f of fixes) {
    if (f.status !== 'open' || !f.site?.repo) continue
    const s = selectableBySite.get(f.site_id) ?? { id: f.site_id, name: f.site.name, count: 0 }
    s.count++
    selectableBySite.set(f.site_id, s)
  }
  const selectSites = [...selectableBySite.values()].sort((a, b) => b.count - a.count)
  const count = (statuses: SeoFixStatus[]) => fixes.filter((f) => statuses.includes(f.status)).length
  const waitingCount = count(['pr_open', 'needs_rob'])
  const summary = [
    { label: 'Your turn', value: waitingCount, tone: waitingCount > 0 ? 'text-[var(--red-strong)]' : 'text-[color:var(--text)]' },
    { label: 'Up next', value: count(['open', 'building']), tone: 'text-[color:var(--text)]' },
    { label: 'Done', value: count(['merged']), tone: 'text-[var(--emerald-strong)]' },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Growth"
        title="Fixes"
        description="Changes that should lift each site in Google. Claude Code makes them, you approve them. Nothing goes live until you merge."
        tabs={<GrowthTabs active="/growth/fixes" waiting={waitingCount} />}
        actions={
          canBuild && buildable > 0 ? (
            <form action={buildAllQueuedAction}>
              <PendingButton pendingLabel="Starting…">
                Build {buildable} now (one per site)
              </PendingButton>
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
      <LiveFixes />
      <div className="grid grid-cols-3 gap-4">
        {summary.map((s) => (
          <div key={s.label} className="os-card p-5">
            <p className="os-label">{s.label}</p>
            <p className={`stat-value mt-2 ${s.tone}`}>{s.value}</p>
          </div>
        ))}
      </div>

      <HowGrowthWorks />

      {!canBuild ? (
        <div className="rounded-card border border-[color:var(--border)] px-4 py-3 text-sm text-[color:var(--text-2)]">
          Build now is off until the fix builder is connected: add SEO_FIX_ROUTINE_ID and SEO_FIX_ROUTINE_TOKEN in Vercel. Fixes still build at 08:52 each morning.
        </div>
      ) : null}
      {GROUPS.map((group) => {
        const rows = fixes.filter((f) => group.statuses.includes(f.status))
        const list =
          rows.length === 0 ? (
            <p className="text-sm text-[color:var(--text-3)]">
              {group.title === 'Your turn' ? 'Nothing needs you right now.' : 'Nothing here.'}
            </p>
          ) : (
            <ul className="space-y-3">
              {rows.map((fix) => (
                <FixRow key={fix.id} fix={fix} canBuild={canBuild} />
              ))}
            </ul>
          )
        const heading = (
          <>
            <h2 className="inline text-lg font-semibold text-[color:var(--text)]">
              {group.title} <span className="text-sm font-normal text-[color:var(--text-3)]">{rows.length}</span>
            </h2>
            <p className="text-xs text-[color:var(--text-3)]">{group.description}</p>
          </>
        )
        return group.collapsed ? (
          <details key={group.title} className="space-y-3">
            <summary className="cursor-pointer">{heading}</summary>
            <div className="mt-3">{list}</div>
          </details>
        ) : (
          <section key={group.title} className="space-y-3">
            <div>{heading}</div>
            {group.title === 'Up next' && canBuild && selectSites.length > 0 ? (
              <BuildSelectedBar action={buildSelectedFixesAction} sites={selectSites} max={MAX_FIXES_PER_RUN} />
            ) : null}
            {list}
          </section>
        )
      })}
    </div>
  )
}
