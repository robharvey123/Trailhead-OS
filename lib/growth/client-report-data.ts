import {
  buildWindows,
  latestDate,
  pctChange,
  shortPath,
  strikingDistance,
  topWithPrior,
  windowTotals,
  movers,
  type DailyPoint,
  type Metrics,
  type QueryPageRow,
} from '@/lib/growth/search-insights'

/**
 * The data behind the client-facing search report PDF (and its email). Pure,
 * so the numbers in the PDF are the same maths as the Growth pages and can be
 * unit tested. Only client-safe fields leave here: fix titles, never the
 * internal detail, evidence, notes or PR links.
 */

export interface ReportFix {
  title: string
  status: string
  updated_at: string
  /** When it went live. updated_at also moves when its results are measured later. */
  live_at?: string | null
}

export interface ClientReportInput {
  site: { name: string; domain: string }
  daily: DailyPoint[]
  rows: QueryPageRow[]
  fixes: ReportFix[]
  days?: number
}

export interface HeadlineStat {
  label: string
  value: string
  prior: string
  /** Plain change sentence, e.g. "Up 12% on the previous 28 days". */
  change: string
  good: boolean | null
}

export interface ClientReport {
  siteName: string
  domain: string
  days: number
  periodLabel: string
  priorLabel: string
  hasData: boolean
  headline: HeadlineStat[]
  summary: string[]
  daily: Array<{ date: string; clicks: number }>
  topSearches: Array<{ search: string; visits: number; shown: number; position: number | null; positionGain: number | null }>
  topPages: Array<{ page: string; visits: number; shown: number; change: number }>
  quickWins: Array<{ search: string; position: number; shown: number; extraVisits: number }>
  climbing: Array<{ search: string; from: number; to: number }>
  done: string[]
  next: string[]
}

const fmt = (n: number) => n.toLocaleString('en-GB')
const pct = (n: number | null) => (n === null ? '0%' : `${Math.round(n * 1000) / 10}%`)

function dateLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function changeSentence(current: number, prior: number, days: number, unit = ''): { text: string; good: boolean | null } {
  if (prior === 0 && current === 0) return { text: 'No change', good: null }
  const p = pctChange(current, prior)
  if (p === null) return { text: `New in the last ${days} days`, good: true }
  if (p === 0) return { text: `Level with the previous ${days} days`, good: null }
  return { text: `${p > 0 ? 'Up' : 'Down'} ${Math.abs(p)}%${unit} on the previous ${days} days`, good: p > 0 }
}

function positionSentence(cur: number | null, pri: number | null, days: number): { text: string; good: boolean | null } {
  if (cur === null || pri === null) return { text: 'Not enough data to compare', good: null }
  const gain = Math.round((pri - cur) * 10) / 10
  if (gain === 0) return { text: `Level with the previous ${days} days`, good: null }
  return gain > 0
    ? { text: `${gain} places higher than the previous ${days} days`, good: true }
    : { text: `${Math.abs(gain)} places lower than the previous ${days} days`, good: false }
}

function summaryLines(cur: Metrics, pri: Metrics, days: number, quickWins: number): string[] {
  const lines: string[] = []
  if (cur.impressions === 0) {
    lines.push(`Google has not shown the site in search in the last ${days} days yet. That is normal for a new site while Google indexes it.`)
    return lines
  }
  lines.push(
    `Over the last ${days} days the site appeared in Google searches ${fmt(cur.impressions)} times and ${fmt(cur.clicks)} people clicked through to it.`
  )
  const visits = pctChange(cur.clicks, pri.clicks)
  if (visits !== null && visits !== 0) {
    lines.push(`Visits from Google are ${visits > 0 ? 'up' : 'down'} ${Math.abs(visits)}% on the ${days} days before.`)
  }
  if (cur.position !== null && pri.position !== null && cur.position !== pri.position) {
    lines.push(
      cur.position < pri.position
        ? `On average the site now sits higher in the results (position ${cur.position}, from ${pri.position}).`
        : `On average the site sits a little lower in the results (position ${cur.position}, from ${pri.position}).`
    )
  }
  if (quickWins > 0) {
    lines.push(
      `${quickWins} ${quickWins === 1 ? 'search is' : 'searches are'} close to the first page of Google. These are the quickest routes to more visits.`
    )
  }
  return lines
}

export function buildClientReport(input: ClientReportInput): ClientReport {
  const days = input.days ?? 28
  const anchor = latestDate(input.daily) ?? new Date().toISOString().slice(0, 10)
  const w = buildWindows(anchor, days)
  const cur = windowTotals(input.daily, w.current)
  const pri = windowTotals(input.daily, w.prior)

  const visits = changeSentence(cur.clicks, pri.clicks, days)
  const shown = changeSentence(cur.impressions, pri.impressions, days)
  const position = positionSentence(cur.position, pri.position, days)
  const ctrChange =
    cur.ctr !== null && pri.ctr !== null && pri.ctr > 0
      ? changeSentence(Math.round(cur.ctr * 10000), Math.round(pri.ctr * 10000), days)
      : { text: 'Not enough data to compare', good: null }

  const wins = strikingDistance(input.rows, w.current, days, { limit: 8, minImpressions: 5 })
  const moved = movers(input.rows, 'query', w, { limit: 6, minImpressions: 5 })

  const since90 = new Date(`${anchor}T00:00:00Z`)
  since90.setUTCDate(since90.getUTCDate() - 90)
  const since90Iso = since90.toISOString()

  return {
    siteName: input.site.name,
    domain: input.site.domain,
    days,
    periodLabel: `${dateLabel(w.current.from)} to ${dateLabel(w.current.to)}`,
    priorLabel: `${dateLabel(w.prior.from)} to ${dateLabel(w.prior.to)}`,
    hasData: cur.impressions > 0 || pri.impressions > 0,
    headline: [
      { label: 'Visits from Google', value: fmt(cur.clicks), prior: fmt(pri.clicks), change: visits.text, good: visits.good },
      { label: 'Times shown in Google', value: fmt(cur.impressions), prior: fmt(pri.impressions), change: shown.text, good: shown.good },
      { label: 'Click rate', value: pct(cur.ctr), prior: pct(pri.ctr), change: ctrChange.text, good: ctrChange.good },
      {
        label: 'Average position',
        value: cur.position === null ? '-' : String(cur.position),
        prior: pri.position === null ? '-' : String(pri.position),
        change: position.text,
        good: position.good,
      },
    ],
    summary: summaryLines(cur, pri, days, wins.length),
    daily: input.daily
      .filter((d) => d.date >= w.current.from && d.date <= w.current.to)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ date: d.date, clicks: d.clicks })),
    topSearches: topWithPrior(input.rows, 'query', w, 10).map((m) => ({
      search: m.key,
      visits: m.current.clicks,
      shown: m.current.impressions,
      position: m.current.position,
      positionGain: m.positionGain,
    })),
    topPages: topWithPrior(input.rows, 'page', w, 8).map((m) => ({
      page: shortPath(m.key),
      visits: m.current.clicks,
      shown: m.current.impressions,
      change: m.clicksDelta,
    })),
    quickWins: wins.map((q) => ({
      search: q.key,
      position: q.position ?? 0,
      shown: q.impressions,
      extraVisits: q.upside,
    })),
    climbing: moved.up.map((m) => ({ search: m.key, from: m.prior.position ?? 0, to: m.current.position ?? 0 })),
    done: input.fixes
      .filter((f) => f.status === 'merged' && (f.live_at ?? f.updated_at) >= since90Iso)
      .sort((a, b) => (b.live_at ?? b.updated_at).localeCompare(a.live_at ?? a.updated_at))
      .slice(0, 8)
      .map((f) => f.title),
    next: input.fixes
      .filter((f) => ['open', 'building', 'pr_open', 'needs_rob'].includes(f.status))
      .slice(0, 6)
      .map((f) => f.title),
  }
}

export function clientReportFilename(siteName: string, anchorLabel = new Date().toISOString().slice(0, 10)): string {
  const slug = siteName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `${slug || 'site'}-search-report-${anchorLabel}.pdf`
}
