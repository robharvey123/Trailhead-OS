import Link from 'next/link'
import { waitsOnRob, type SeoFix, type SeoFixStatus } from '@/lib/db/seo-fixes'

const BADGE: Partial<Record<SeoFixStatus, { label: string; className: string }>> = {
  pr_open: { label: 'Ready to review', className: 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' },
  needs_rob: { label: 'Needs you', className: 'border-[var(--red)]/40 bg-[var(--red-dim)] text-[var(--red-strong)]' },
  building: { label: 'Being built', className: 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' },
  open: { label: 'Up next', className: 'border-[color:var(--border)] text-[color:var(--text-2)]' },
}

/** The fixes queued for one site, with the next step for each. Full controls live on /growth/fixes. */
export default function SiteFixes({ fixes }: { fixes: SeoFix[] }) {
  return (
    <section className="os-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[color:var(--text)]">What to fix next</h2>
          <p className="text-xs text-[color:var(--text-3)]">
            Picked from this site&apos;s Google numbers by the daily report. {fixes[0]?.site?.auto_seo ? 'Automatic SEO is on, so they go live once their tests pass.' : 'Claude Code builds each one for you to approve.'}
          </p>
        </div>
        <Link href="/growth/fixes" className="btn btn-secondary btn-sm">
          All fixes
        </Link>
      </div>
      {fixes.length === 0 ? (
        <p className="mt-3 text-sm text-[color:var(--text-3)]">Nothing queued for this site. New fixes arrive with the 07:41 report.</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {fixes.slice(0, 5).map((fix) => {
            const badge =
              fix.status === 'pr_open' && !waitsOnRob(fix)
                ? { ...BADGE.pr_open!, label: 'Going live' }
                : fix.status === 'needs_rob' && !waitsOnRob(fix)
                  ? { ...BADGE.open!, label: 'Checking by itself' }
                  : BADGE[fix.status]
            return (
              <li key={fix.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-[color:var(--border)] pt-3 first:border-t-0 first:pt-0">
                <div className="min-w-0">
                  <p className="font-medium text-[color:var(--text)]">{fix.title}</p>
                  {fix.evidence ? <p className="mt-0.5 text-xs text-[color:var(--text-3)]">{fix.evidence}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {badge ? (
                    <span className={`rounded-chip border px-3 py-1 text-xs font-medium ${badge.className}`}>{badge.label}</span>
                  ) : null}
                  {fix.pr_url ? (
                    <a href={fix.pr_url} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">
                      Review PR
                    </a>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
