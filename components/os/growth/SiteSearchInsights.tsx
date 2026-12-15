import { CTR_MODEL_LABEL } from '@/lib/growth/ctr'
import {
  buildWindows,
  cannibalisation,
  duplicateHosts,
  latestDate,
  movers,
  normaliseDaily,
  opportunityPoints,
  overlaySeries,
  positionBands,
  shortPath,
  strikingDistance,
  topWithPrior,
  type DailyPoint,
  type Mover,
  type QueryPageRow,
} from '@/lib/growth/search-insights'
import {
  OpportunityScatter,
  PositionBandsChart,
  PositionTrendChart,
  TrafficOverlayChart,
} from '@/components/os/growth/SearchCharts'

const int = new Intl.NumberFormat('en-GB')

function Gain({ value, suffix = '' }: { value: number | null; suffix?: string }) {
  if (value === null || value === 0) return <span className="text-[color:var(--text-3)]">—</span>
  const good = value > 0
  return (
    <span
      className={`rounded-pill px-2 py-0.5 text-[11px] font-medium tabular-nums ${
        good ? 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' : 'bg-[var(--red-dim)] text-[var(--red-strong)]'
      }`}
    >
      {good ? '+' : ''}
      {value}
      {suffix}
    </span>
  )
}

function pos(p: number | null): string {
  return p === null ? '—' : String(p)
}

function MoverTable({ title, rows, kind, by }: { title: string; rows: Mover[]; kind: 'move' | 'new' | 'lost'; by: 'query' | 'page' }) {
  return (
    <div className="os-card p-5">
      <h3 className="text-sm font-semibold text-[color:var(--text)]">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-[color:var(--text-3)]">Nothing here this period.</p>
      ) : (
        <table className="data-table mt-3 text-sm">
          <thead>
            <tr>
              <th>{by === 'query' ? 'Query' : 'Page'}</th>
              <th className="text-right">Position</th>
              <th className="text-right">Impr.</th>
              <th className="text-right">{kind === 'move' ? 'Moved' : 'Clicks'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.key}>
                <td className="max-w-[16rem] truncate" title={m.key}>
                  {by === 'page' ? shortPath(m.key) : m.key}
                </td>
                <td className="text-right tabular-nums">
                  {kind === 'lost' ? pos(m.prior.position) : `${pos(m.prior.position)} → ${pos(m.current.position)}`}
                </td>
                <td className="text-right tabular-nums">
                  {int.format(kind === 'lost' ? m.prior.impressions : m.current.impressions)}
                </td>
                <td className="text-right">
                  {kind === 'move' ? <Gain value={m.positionGain} /> : int.format(kind === 'lost' ? m.prior.clicks : m.current.clicks)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

export default function SiteSearchInsights({ daily: rawDaily, rows }: { daily: DailyPoint[]; rows: QueryPageRow[] }) {
  const daily = normaliseDaily(rawDaily as unknown as Array<Record<string, unknown>>)
  const anchor = latestDate(daily)
  if (!anchor) {
    return (
      <div className="os-card p-6 text-sm text-[color:var(--text-3)]">
        No Search Console data yet. The nightly sync fills this in, or press Sync GSC now.
      </div>
    )
  }
  const w = buildWindows(anchor, 28)
  const overlay = overlaySeries(daily, w)
  const bands = positionBands(rows, w)
  const queryMoves = movers(rows, 'query', w)
  const pageMoves = movers(rows, 'page', w)
  const striking = strikingDistance(rows, w.current, w.days)
  const cannibals = cannibalisation(rows, w.current)
  const topPages = topWithPrior(rows, 'page', w, 15)
  const dupes = duplicateHosts([...new Set(rows.filter((r) => r.date >= w.current.from).map((r) => r.page))])
  const scatter = opportunityPoints(rows, w.current)

  const range = (from: string, to: string) =>
    `${new Date(`${from}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} to ${new Date(`${to}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-[color:var(--text)]">Search performance</h2>
        <p className="text-xs text-[color:var(--text-3)]">
          Google Search Console, {range(w.current.from, w.current.to)} against {range(w.prior.from, w.prior.to)}. Search Console runs about two days behind.
        </p>
      </div>

      {dupes.length > 0 ? (
        <div className="rounded-card border border-[var(--red)]/40 bg-[var(--red-dim)] px-4 py-3 text-sm text-[var(--red-strong)]">
          The same page is indexed on two addresses (www and bare, or http and https): {dupes.slice(0, 5).join(', ')}. Redirect one to the other and set a canonical.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TrafficOverlayChart rows={overlay} />
        <PositionTrendChart rows={overlay} />
        <PositionBandsChart rows={bands} />
        <OpportunityScatter points={scatter} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <MoverTable title="Queries moving up" rows={queryMoves.up} kind="move" by="query" />
        <MoverTable title="Queries moving down" rows={queryMoves.down} kind="move" by="query" />
        <MoverTable title="New queries" rows={queryMoves.new} kind="new" by="query" />
        <MoverTable title="Queries that stopped showing" rows={queryMoves.lost} kind="lost" by="query" />
        <MoverTable title="Pages moving up" rows={pageMoves.up} kind="move" by="page" />
        <MoverTable title="Pages moving down" rows={pageMoves.down} kind="move" by="page" />
      </div>

      <div className="os-card p-5">
        <h3 className="text-sm font-semibold text-[color:var(--text)]">Striking distance: queries at positions 4 to 20</h3>
        <p className="mt-1 text-xs text-[color:var(--text-3)]">
          Ranked by estimated extra clicks a month at position 3. {CTR_MODEL_LABEL}
        </p>
        {striking.length === 0 ? (
          <p className="mt-2 text-xs text-[color:var(--text-3)]">No queries in range with enough impressions yet.</p>
        ) : (
          <table className="data-table mt-3 text-sm">
            <thead>
              <tr>
                <th>Query</th>
                <th className="text-right">Position</th>
                <th className="text-right">Impressions</th>
                <th className="text-right">Clicks</th>
                <th className="text-right">Est. extra clicks/month</th>
              </tr>
            </thead>
            <tbody>
              {striking.map((s) => (
                <tr key={s.key}>
                  <td>{s.key}</td>
                  <td className="text-right tabular-nums">{pos(s.position)}</td>
                  <td className="text-right tabular-nums">{int.format(s.impressions)}</td>
                  <td className="text-right tabular-nums">{int.format(s.clicks)}</td>
                  <td className="text-right tabular-nums">{int.format(s.upside)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="os-card p-5">
          <h3 className="text-sm font-semibold text-[color:var(--text)]">Top pages</h3>
          <table className="data-table mt-3 text-sm">
            <thead>
              <tr>
                <th>Page</th>
                <th className="text-right">Clicks</th>
                <th className="text-right">Impressions</th>
                <th className="text-right">Position</th>
                <th className="text-right">Moved</th>
              </tr>
            </thead>
            <tbody>
              {topPages.map((p) => (
                <tr key={p.key}>
                  <td className="max-w-[16rem] truncate" title={p.key}>
                    {shortPath(p.key)}
                  </td>
                  <td className="text-right tabular-nums">
                    {int.format(p.current.clicks)} <span className="text-[color:var(--text-3)]">({int.format(p.prior.clicks)})</span>
                  </td>
                  <td className="text-right tabular-nums">
                    {int.format(p.current.impressions)}{' '}
                    <span className="text-[color:var(--text-3)]">({int.format(p.prior.impressions)})</span>
                  </td>
                  <td className="text-right tabular-nums">{pos(p.current.position)}</td>
                  <td className="text-right">
                    <Gain value={p.positionGain} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-[color:var(--text-3)]">Prior 28 days in brackets.</p>
        </div>

        <div className="os-card p-5">
          <h3 className="text-sm font-semibold text-[color:var(--text)]">Pages competing for the same search</h3>
          <p className="mt-1 text-xs text-[color:var(--text-3)]">
            Queries where two or more pages each take at least 15% of impressions. Pick one page to own the query and point the others at it.
          </p>
          {cannibals.length === 0 ? (
            <p className="mt-2 text-xs text-[color:var(--text-3)]">None found this period.</p>
          ) : (
            <ul className="mt-3 space-y-3 text-sm">
              {cannibals.map((c) => (
                <li key={c.query}>
                  <p className="font-medium text-[color:var(--text)]">
                    {c.query} <span className="text-xs font-normal text-[color:var(--text-3)]">{int.format(c.impressions)} impressions</span>
                  </p>
                  <ul className="mt-1 space-y-0.5 text-xs text-[color:var(--text-2)]">
                    {c.pages.map((p) => (
                      <li key={p.page} className="flex justify-between gap-3">
                        <span className="truncate" title={p.page}>
                          {shortPath(p.page)}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {Math.round(p.share * 100)}% · pos {pos(p.position)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
