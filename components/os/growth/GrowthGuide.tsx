/**
 * Plain-English explainers for the Growth pages: how the daily loop works and
 * what the Search Console numbers mean. Collapsed by default so they stay out
 * of the way once learned.
 */

const STEPS = [
  { time: '05:00', title: 'Google data comes in', body: 'Search Console numbers for every site are copied into the OS overnight. Google runs about 2 days behind.' },
  { time: '07:41', title: 'The daily report picks fixes', body: 'Claude reads the numbers and adds up to 3 fixes per site to the Fixes tab, most valuable first.' },
  { time: '08:52', title: 'Claude Code builds them', body: "One fix per site is built as a pull request (PR) on that site's code. To catch a site up, tick several fixes and build them at once, one PR each." },
  { time: 'You', title: 'You decide', body: 'Check the PR and its preview, then press Merge on the Fixes page (or merge on GitHub) and the change goes live. Close it and nothing changes. Fixes that are not code land under Needs you.' },
]

export function HowGrowthWorks({ open = false }: { open?: boolean }) {
  return (
    <details className="os-card p-5" open={open}>
      <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text)]">How Growth works</summary>
      <ol className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="rounded-card border border-[color:var(--border)] p-4">
            <p className="text-xs font-semibold text-[color:var(--accent-strong)]">
              {i + 1}. {s.time}
            </p>
            <p className="mt-1 text-sm font-medium text-[color:var(--text)]">{s.title}</p>
            <p className="mt-1 text-xs text-[color:var(--text-2)]">{s.body}</p>
          </li>
        ))}
      </ol>
    </details>
  )
}

const TERMS = [
  { term: 'Visits', body: 'Clicks from Google search results to the site.' },
  { term: 'Shown', body: 'Impressions: how many times the site appeared in someone’s results.' },
  { term: 'Click rate', body: 'Visits divided by times shown. Low click rate on a page that ranks well usually means the title needs work.' },
  { term: 'Position', body: 'Average place in Google results. Lower is better: 1 to 10 is page one. A rising number is bad news.' },
  { term: 'Green / red', body: 'Change against the 28 days before. Green is good, red is worse.' },
]

export function SearchTerms() {
  return (
    <details className="text-xs text-[color:var(--text-2)]">
      <summary className="cursor-pointer font-semibold text-[color:var(--text-2)]">What these numbers mean</summary>
      <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
        {TERMS.map((t) => (
          <div key={t.term}>
            <dt className="inline font-semibold text-[color:var(--text)]">{t.term}: </dt>
            <dd className="inline">{t.body}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
