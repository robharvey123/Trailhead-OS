import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getSeoFixes, type SeoFix, type SeoFixStatus } from '@/lib/db/seo-fixes'
import { PendingButton } from '@/components/growth/PendingButton'
import PageHeader from '@/components/ui/PageHeader'
import { reopenSeoFixAction, skipSeoFixAction } from './actions'

export const metadata = { title: 'SEO fixes' }

const STATUS_LABEL: Record<SeoFixStatus, string> = {
  open: 'Queued',
  building: 'Building',
  pr_open: 'PR ready for you',
  needs_rob: 'Needs you',
  merged: 'Merged',
  closed: 'Closed',
  skipped: 'Skipped',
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

const GROUPS: Array<{ title: string; description: string; statuses: SeoFixStatus[] }> = [
  { title: 'Waiting on you', description: 'Pull requests to review and merge, and fixes that need a decision or a manual step.', statuses: ['pr_open', 'needs_rob'] },
  { title: 'Queued', description: 'The fix builder opens at most one PR per site each morning, highest-ranked fix first.', statuses: ['open', 'building'] },
  { title: 'Done', description: 'Merged, closed or skipped.', statuses: ['merged', 'closed', 'skipped'] },
]

function FixRow({ fix }: { fix: SeoFix }) {
  const skip = skipSeoFixAction.bind(null, fix.id)
  const reopen = reopenSeoFixAction.bind(null, fix.id)
  return (
    <li className="os-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-[color:var(--text-3)]">
            {fix.site?.name ?? 'Unknown site'} · #{fix.rank} from{' '}
            {new Date(`${fix.report_date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
            {fix.target ? ` · ${fix.target}` : ''}
          </p>
          <p className="mt-1 font-medium text-[color:var(--text)]">{fix.title}</p>
        </div>
        <span className={`shrink-0 rounded-pill border px-3 py-1 text-xs font-medium ${STATUS_CLASS[fix.status]}`}>
          {STATUS_LABEL[fix.status]}
        </span>
      </div>
      <p className="mt-2 text-sm text-[color:var(--text-2)]">{fix.detail}</p>
      {fix.evidence ? <p className="mt-1 text-xs text-[color:var(--text-3)]">{fix.evidence}</p> : null}
      {fix.note ? <p className="mt-2 text-xs text-[color:var(--text-2)]">{fix.note}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {fix.pr_url ? (
          <a href={fix.pr_url} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">
            Review PR{fix.pr_number ? ` #${fix.pr_number}` : ''}
          </a>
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

export default async function SeoFixesPage() {
  const supabase = await createClient()
  const fixes = await getSeoFixes(supabase).catch(() => [])

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={
          <Link href="/growth/search" className="hover:text-[color:var(--accent-strong)]">
            Search performance
          </Link>
        }
        title="SEO fixes"
        description="Fixes from the daily search report. Claude Code builds each one as a pull request on the site's own repo. Nothing goes live until you merge it."
      />
      {GROUPS.map((group) => {
        const rows = fixes.filter((f) => group.statuses.includes(f.status))
        return (
          <section key={group.title} className="space-y-3">
            <div>
              <h2 className="text-lg font-semibold text-[color:var(--text)]">
                {group.title} <span className="text-sm font-normal text-[color:var(--text-3)]">{rows.length}</span>
              </h2>
              <p className="text-xs text-[color:var(--text-3)]">{group.description}</p>
            </div>
            {rows.length === 0 ? (
              <p className="text-sm text-[color:var(--text-3)]">Nothing here.</p>
            ) : (
              <ul className="space-y-3">
                {rows.map((fix) => (
                  <FixRow key={fix.id} fix={fix} />
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
