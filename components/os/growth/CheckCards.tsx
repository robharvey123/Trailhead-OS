import { askedGoogleAction, skipSeoFixAction } from '@/app/(os)/growth/fixes/actions'
import { PendingButton } from '@/components/growth/PendingButton'
import type { SeoFix } from '@/lib/db/seo-fixes'
import { jobProgress, notIndexed, parseJob } from '@/lib/growth/autopilot/jobs'

/** Pages Google has not listed after two weeks, from every site, as one list with one button. */
export function AskGoogleCard({ fixes }: { fixes: SeoFix[] }) {
  const count = fixes.reduce((n, f) => n + notIndexed(f.auto_job).length, 0)
  return (
    <li className="os-card border-l-4 border-l-[color:var(--accent)] p-5">
      <p className="font-medium text-[color:var(--text)]">Ask Google to index {count === 1 ? 'this page' : `these ${count} pages`}</p>
      <p className="mt-1 text-sm text-[color:var(--text-2)]">
        Google has not listed {count === 1 ? 'it' : 'them'} after two weeks. In Search Console, paste each address into the search bar at the top and press Request indexing.
      </p>
      <ul className="mt-3 divide-y divide-[color:var(--border)] rounded-card bg-[var(--surface)] px-3 text-sm">
        {fixes.map((f) => {
          const job = parseJob(f.auto_job)
          const host = (job?.kind === 'index' && job.host) || f.site?.domain
          return (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-medium text-[color:var(--text-2)]">{f.site?.name}</p>
                {notIndexed(f.auto_job).map((path) => (
                  <a key={path} href={`https://${host}${path}`} target="_blank" rel="noreferrer" className="block break-all text-[color:var(--accent-strong)] underline">
                    {`https://${host}${path}`}
                  </a>
                ))}
              </div>
              <form action={skipSeoFixAction.bind(null, f.id)}>
                <PendingButton pendingLabel="Stopping…" className="btn-sm">Stop checking</PendingButton>
              </form>
            </li>
          )
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a href="https://search.google.com/search-console" target="_blank" rel="noreferrer" className="btn btn-ghost">
          Open Search Console
        </a>
        <form action={askedGoogleAction}>
          <PendingButton variant="primary" pendingLabel="Saving…">I&apos;ve asked Google</PendingButton>
        </form>
      </div>
    </li>
  )
}

/** Checks Trailhead OS is doing by itself. Nothing to press. */
export function CheckingList({ fixes }: { fixes: SeoFix[] }) {
  return (
    <ul className="os-card divide-y divide-[color:var(--border)] p-0">
      {fixes.map((fix) => (
        <li key={fix.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm">
          <span className="text-xs font-medium text-[color:var(--text-2)]">{fix.site?.name}</span>
          <span className="min-w-0 flex-1 text-[color:var(--text)]">{fix.title}</span>
          <span className="text-xs text-[color:var(--text-3)]">{jobProgress(fix.auto_job)}</span>
        </li>
      ))}
    </ul>
  )
}
