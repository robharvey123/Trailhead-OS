import Sparkline from '@/components/os/growth/Sparkline'
import { PendingButton } from '@/components/growth/PendingButton'
import type { Ga4Site, LeadsCount, SiteGa4Data } from '@/lib/db/ga4'
import {
  eventLines,
  landingLabel,
  linesFor,
  pct,
  totalsFor,
  type Ga4Line,
} from '@/lib/growth/ga4-insights'

const int = new Intl.NumberFormat('en-GB')
const rate = (v: number | null) => (v === null ? '—' : `${Math.round(v * 1000) / 10}%`)
const shortDate = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''

export function Ga4Delta({ current, prior, points }: { current: number | null; prior: number | null; points?: boolean }) {
  if (current === null || prior === null) return null
  let label: string
  let good: boolean
  if (points) {
    const d = Math.round((current - prior) * 1000) / 10
    if (d === 0) return null
    label = `${d > 0 ? '+' : ''}${d}pt`
    good = d > 0
  } else {
    const d = pct(current, prior)
    if (d === null || d === 0) return null
    label = `${d > 0 ? '+' : ''}${d}%`
    good = d > 0
  }
  return (
    <span
      className={`rounded-pill px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
        good ? 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' : 'bg-[var(--red-dim)] text-[var(--red-strong)]'
      }`}
    >
      {label}
    </span>
  )
}

/** How to link a site's GA4 property. Shown until the first good sync. */
export function Ga4SetupSteps({ serviceEmail, domain }: { serviceEmail: string | null; domain: string }) {
  return (
    <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-xs text-[color:var(--text-2)]">
      <li>
        In GA4, open the property for {domain.replace(/^www\./, '')}, then Admin, Property access management, Add users.
      </li>
      <li>
        Add <code className="rounded bg-[var(--surface-2)] px-1 py-0.5 text-[11px]">{serviceEmail ?? 'the OS service account (GOOGLE_DRIVE_SERVICE_ACCOUNT is not set)'}</code> as a Viewer, with
        email notification off.
      </li>
      <li>Press Refresh Analytics here. The OS finds the property from its web stream; if it can&apos;t, type the property ID in Settings.</li>
    </ol>
  )
}

function LineTable({
  title,
  hint,
  lines,
  label = (k: string) => k,
  showKeyEvents,
}: {
  title: string
  hint: string
  lines: Ga4Line[]
  label?: (k: string) => string
  showKeyEvents: boolean
}) {
  return (
    <div className="os-card min-w-0 p-5">
      <p className="text-sm font-semibold text-[color:var(--text)]">{title}</p>
      <p className="mt-0.5 text-xs text-[color:var(--text-3)]">{hint}</p>
      {lines.length === 0 ? (
        <p className="mt-3 text-xs text-[color:var(--text-3)]">No visits recorded in these 28 days.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[color:var(--text-3)]">
                <th className="pb-1.5 font-medium" />
                <th className="pb-1.5 text-right font-medium">Sessions</th>
                <th className="pb-1.5 text-right font-medium">Engaged</th>
                {showKeyEvents ? <th className="pb-1.5 text-right font-medium">Key events</th> : null}
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key} className="border-t border-[color:var(--border)]">
                  <td className="max-w-[16rem] truncate py-1.5 pr-2 text-[color:var(--text)]" title={label(l.key)}>
                    {label(l.key)}
                  </td>
                  <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-[color:var(--text)]">
                    {int.format(l.sessions)}{' '}
                    {l.priorSessions > 0 ? (
                      <Ga4Delta current={l.sessions} prior={l.priorSessions} />
                    ) : l.sessions > 0 ? (
                      <span className="text-[10px] text-[color:var(--text-3)]">new</span>
                    ) : null}
                  </td>
                  <td className="py-1.5 text-right tabular-nums text-[color:var(--text-2)]">{rate(l.engagementRate)}</td>
                  {showKeyEvents ? (
                    <td className="py-1.5 text-right tabular-nums text-[color:var(--text-2)]">
                      {l.keyEvents > 0 ? int.format(l.keyEvents) : '—'}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/**
 * The Google Analytics panel on a Growth site page: who came, from where, what
 * they landed on, what they did, and whether the form submits GA4 saw match the
 * enquiries that reached Leads.
 */
export default function SiteVisitors({
  site,
  data,
  leads,
  serviceEmail,
  refreshAction,
}: {
  site: Ga4Site
  data: SiteGa4Data
  leads: LeadsCount | null
  serviceEmail: string | null
  refreshAction: () => Promise<void>
}) {
  const cur = totalsFor(data.summary, 'current')
  const pri = totalsFor(data.summary, 'prior')
  const hasData = data.summary.length > 0
  const daily = data.daily.slice(-28)
  const anyKeyEvents = data.breakdown.some((b) => b.key_events > 0)
  const events = eventLines(data.breakdown)

  const stats = [
    { label: 'Users', value: int.format(cur.users), delta: <Ga4Delta current={cur.users} prior={pri.users} />, spark: daily.map((d) => d.users) },
    { label: 'New users', value: int.format(cur.newUsers), delta: <Ga4Delta current={cur.newUsers} prior={pri.newUsers} />, spark: daily.map((d) => d.new_users) },
    { label: 'Sessions', value: int.format(cur.sessions), delta: <Ga4Delta current={cur.sessions} prior={pri.sessions} />, spark: daily.map((d) => d.sessions) },
    {
      label: 'Engagement rate',
      value: rate(cur.engagementRate),
      delta: <Ga4Delta current={cur.engagementRate} prior={pri.engagementRate} points />,
      spark: daily.map((d) => (d.sessions > 0 ? d.engaged_sessions / d.sessions : 0)),
    },
    {
      label: 'Key events',
      value: int.format(Math.round(cur.keyEvents)),
      delta: <Ga4Delta current={cur.keyEvents} prior={pri.keyEvents} />,
      sub: cur.keyEventRate !== null ? `${rate(cur.keyEventRate)} of sessions` : null,
      spark: daily.map((d) => d.key_events),
    },
  ]

  return (
    <section id="visitors" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[color:var(--text)]">Visitors · Google Analytics</h2>
          <p className="text-xs text-[color:var(--text-3)]">
            {hasData
              ? `${shortDate(cur.from)} to ${shortDate(cur.to)}, compared with the 28 days before. Every visitor, not just Google search.`
              : 'Who visits, where from, what they land on and what they do.'}
            {site.last_ga4_sync_at
              ? ` Updated ${new Date(site.last_ga4_sync_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' })}.`
              : ''}
          </p>
        </div>
        <form action={refreshAction}>
          <PendingButton pendingLabel="Fetching from Analytics…">Refresh Analytics</PendingButton>
        </form>
      </div>

      {site.last_ga4_error ? (
        <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">
          Analytics is not updating
          {site.last_ga4_error_at ? ` since ${new Date(site.last_ga4_error_at).toLocaleString('en-GB')}` : ''}: {site.last_ga4_error}
        </div>
      ) : null}

      {!hasData ? (
        <div className="os-card p-5">
          <p className="text-sm font-medium text-[color:var(--text)]">
            {site.ga4_property_id ? `GA4 property ${site.ga4_property_id} is linked; numbers arrive with the next sync.` : 'No GA4 property linked yet.'}
          </p>
          {!site.ga4_property_id ? <Ga4SetupSteps serviceEmail={serviceEmail} domain={site.domain} /> : null}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            {stats.map((s) => (
              <div key={s.label} className="os-card p-5">
                <p className="os-label">{s.label}</p>
                <p className="mt-2 flex items-center gap-2">
                  <span className="stat-value">{s.value}</span>
                  {s.delta}
                </p>
                {'sub' in s && s.sub ? <p className="mt-0.5 text-[11px] text-[color:var(--text-3)]">{s.sub}</p> : null}
                <div className="mt-3 h-[30px]">{s.spark.length >= 2 ? <Sparkline values={s.spark} /> : null}</div>
              </div>
            ))}
          </div>

          {leads ? (
            <div className="os-card flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
              <div>
                <p className="font-medium text-[color:var(--text)]">
                  {leads.label}: {int.format(leads.current)}{' '}
                  <span className="font-normal text-[color:var(--text-3)]">(prior 28 days {int.format(leads.prior)})</span>
                </p>
                <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
                  {anyKeyEvents
                    ? `GA4 counted ${int.format(Math.round(cur.keyEvents))} key events in the same days. A big gap means a form is not firing its event, or events are counting more than submits.`
                    : 'GA4 has no key events marked for this site, so form submits are not being counted as conversions. Mark the form submit event as a key event in GA4 Admin, Events.'}
                  {leads.since && leads.since > (pri.from ?? '') ? ` The OS has held these since ${shortDate(leads.since)}.` : ''}
                </p>
              </div>
              <a href={leads.href} className="btn btn-secondary btn-sm">
                Open
              </a>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <LineTable
              title="Where visitors come from"
              hint="GA4's channel for each session. Engaged means they stayed 10 seconds, saw 2 pages, or did a key event."
              lines={linesFor(data.breakdown, 'channel', 10)}
              showKeyEvents={anyKeyEvents}
            />
            <LineTable
              title="Top sources"
              hint="Source / medium: the site or campaign that sent them."
              lines={linesFor(data.breakdown, 'source', 10)}
              showKeyEvents={anyKeyEvents}
            />
            <LineTable
              title="Landing pages"
              hint="The first page of each session. Low engagement on a busy page is the one to fix first."
              lines={linesFor(data.breakdown, 'landing_page', 12)}
              label={landingLabel}
              showKeyEvents={anyKeyEvents}
            />
            <div className="os-card min-w-0 p-5">
              <p className="text-sm font-semibold text-[color:var(--text)]">What visitors did</p>
              <p className="mt-0.5 text-xs text-[color:var(--text-3)]">
                Events the site sends, without GA4&apos;s automatic ones (page views, scrolls). Key events are the conversions.
              </p>
              {events.length === 0 ? (
                <p className="mt-3 text-xs text-[color:var(--text-3)]">
                  Only automatic events so far. The site needs events on its forms and main buttons to show what visitors do.
                </p>
              ) : (
                <table className="mt-3 w-full text-xs">
                  <thead>
                    <tr className="text-left text-[color:var(--text-3)]">
                      <th className="pb-1.5 font-medium" />
                      <th className="pb-1.5 text-right font-medium">Times</th>
                      <th className="pb-1.5 text-right font-medium">People</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((e) => (
                      <tr key={e.name} className="border-t border-[color:var(--border)]">
                        <td className="py-1.5 pr-2 text-[color:var(--text)]">
                          <span className="font-mono text-[11px]">{e.name}</span>
                          {e.isKey ? (
                            <span className="ml-2 rounded-chip bg-[var(--accent-dim)] px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--accent-strong)]">
                              key event
                            </span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-[color:var(--text)]">
                          {int.format(e.count)}{' '}
                          {e.priorCount > 0 ? <Ga4Delta current={e.count} prior={e.priorCount} /> : null}
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-[color:var(--text-2)]">{int.format(e.users)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
