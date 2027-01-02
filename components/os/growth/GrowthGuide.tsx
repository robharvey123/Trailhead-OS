/**
 * Plain-English explainers for the Growth pages: how the daily loop works and
 * what the Search Console numbers mean. Collapsed by default so they stay out
 * of the way once learned.
 */

const STEPS = [
  { time: '05:00', title: 'Google data comes in', body: 'Search Console numbers for every site are copied into the OS overnight. Google runs about 2 days behind.' },
  { time: '07:41', title: 'The daily report picks fixes', body: 'Claude reads the numbers and adds up to 3 fixes per site to the Fixes tab, most valuable first.' },
  { time: 'All day', title: 'Claude Code builds and tests them', body: 'Each fix becomes its own pull request (PR) with its tests run. With automatic SEO on, the whole queue is worked through. With it off, a site waits for you to press Build.' },
  { time: 'Then', title: 'It goes live and is checked', body: 'With automatic SEO on, a fix that passes its tests goes live and the page is checked. If the page breaks, the change is undone. Prices, customer claims and anything beyond marketing pages wait for you.' },
  { time: '28 days', title: 'Results are measured', body: 'Each change is compared with the 28 days before it. One that did nothing gets a second try. One that hurt the page is undone.' },
  { time: 'Monday', title: 'You sign off the plan', body: 'A weekly review says what worked and recommends what to do next on each site. Nothing in it is built until you sign it off on the Weekly plan tab.' },
]

export function HowGrowthWorks({ open = false }: { open?: boolean }) {
  return (
    <details className="os-card p-5" open={open}>
      <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text)]">How Growth works</summary>
      <ol className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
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
