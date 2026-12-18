import { aggregate, buildWindows, latestDate, windowTotals, type DailyPoint, type QueryPageRow } from '@/lib/growth/search-insights'

/**
 * 6-month Growth goals (seo_goals). The current value is worked out live from
 * Search Console and Google Analytics, then compared with where a straight
 * line from baseline to target says it should be today. Pure, so the Growth
 * page and the client report show the same thing.
 */

export type GoalMetric = 'google_visits' | 'page_one_searches' | 'contacts'

export const GOAL_METRICS: GoalMetric[] = ['google_visits', 'page_one_searches', 'contacts']

export const GOAL_META: Record<GoalMetric, { label: string; unit: string; explain: string }> = {
  google_visits: {
    label: 'Visits from Google a month',
    unit: 'visits',
    explain: 'People who clicked through to the site from a Google search in the last 28 days.',
  },
  page_one_searches: {
    label: 'Searches on page one of Google',
    unit: 'searches',
    explain: 'Different searches where the site shows in the top 10 results and is seen at least 10 times a month.',
  },
  contacts: {
    label: 'Times people got in touch a month',
    unit: 'contacts',
    explain: 'Calls, emails and forms sent from the site in the last 28 days.',
  },
}

export interface GoalRow {
  metric: GoalMetric
  baseline: number
  target: number
  start_date: string
  target_date: string
  note: string | null
}

export type GoalStatus = 'ahead' | 'on_track' | 'behind' | 'not_started' | 'no_data'

export interface GoalProgress {
  metric: GoalMetric
  label: string
  explain: string
  unit: string
  baseline: number
  target: number
  current: number | null
  /** Where a straight line from baseline to target says it should be today. */
  expectedNow: number
  /** Share of the way from baseline to target, 0..100 (capped). */
  pctToTarget: number
  /** Share of the time used, 0..100. */
  pctTime: number
  status: GoalStatus
  statusText: string
  startLabel: string
  targetLabel: string
}

export function normaliseGoals(rows: Array<Record<string, unknown>>): GoalRow[] {
  return rows
    .filter((r) => GOAL_METRICS.includes(r.metric as GoalMetric))
    .map((r) => ({
      metric: r.metric as GoalMetric,
      baseline: Number(r.baseline ?? 0) || 0,
      target: Number(r.target ?? 0) || 0,
      start_date: String(r.start_date),
      target_date: String(r.target_date),
      note: (r.note as string | null) ?? null,
    }))
    .sort((a, b) => GOAL_METRICS.indexOf(a.metric) - GOAL_METRICS.indexOf(b.metric))
}

/** Live values for each measure; null when the source has no data. */
export function currentGoalValues(input: {
  gscDaily: DailyPoint[]
  rows: QueryPageRow[]
  contacts: number | null
}): Record<GoalMetric, number | null> {
  const anchor = latestDate(input.gscDaily)
  if (!anchor) return { google_visits: null, page_one_searches: null, contacts: input.contacts }
  const w = buildWindows(anchor, 28).current
  const visits = windowTotals(input.gscDaily, w).clicks
  let pageOne = 0
  for (const m of aggregate(input.rows, 'query', w).values()) {
    if (m.position !== null && m.position <= 10 && m.impressions >= 10) pageOne++
  }
  return { google_visits: visits, page_one_searches: input.rows.length ? pageOne : null, contacts: input.contacts }
}

const DAY = 86400_000
const dateLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const fmt = (v: number) => Math.round(v).toLocaleString('en-GB')

export function goalProgress(goal: GoalRow, current: number | null, today = new Date().toISOString().slice(0, 10)): GoalProgress {
  const meta = GOAL_META[goal.metric]
  const start = Date.parse(`${goal.start_date}T00:00:00Z`)
  const end = Date.parse(`${goal.target_date}T00:00:00Z`)
  const now = Date.parse(`${today}T00:00:00Z`)
  const span = Math.max(end - start, DAY)
  const t = Math.min(Math.max((now - start) / span, 0), 1)
  const expectedNow = goal.baseline + (goal.target - goal.baseline) * t
  const gap = goal.target - goal.baseline
  const pctToTarget =
    current === null || gap === 0 ? (current !== null && current >= goal.target ? 100 : 0) : Math.min(Math.max(((current - goal.baseline) / gap) * 100, 0), 100)

  let status: GoalStatus
  let statusText: string
  if (current === null) {
    status = 'no_data'
    statusText = 'Waiting for data'
  } else if (current >= goal.target) {
    status = 'ahead'
    statusText = 'Target reached'
  } else if ((now - start) / DAY < 28) {
    // The 28-day measures need a month before pace means anything.
    status = 'not_started'
    statusText = `Just started. First real check on ${dateLabel(new Date(start + 28 * DAY).toISOString().slice(0, 10))}`
  } else if (current >= expectedNow * 1.1) {
    status = 'ahead'
    statusText = `Ahead of plan: ${fmt(current)} against ${fmt(expectedNow)} expected by now`
  } else if (current >= expectedNow * 0.85) {
    status = 'on_track'
    statusText = `On track: ${fmt(current)} against ${fmt(expectedNow)} expected by now`
  } else {
    status = 'behind'
    statusText = `Behind plan: ${fmt(current)} against ${fmt(expectedNow)} expected by now`
  }

  return {
    metric: goal.metric,
    label: meta.label,
    explain: meta.explain,
    unit: meta.unit,
    baseline: goal.baseline,
    target: goal.target,
    current,
    expectedNow,
    pctToTarget: Math.round(pctToTarget),
    pctTime: Math.round(t * 100),
    status,
    statusText,
    startLabel: dateLabel(goal.start_date),
    targetLabel: dateLabel(goal.target_date),
  }
}

export function buildGoals(goals: GoalRow[], values: Record<GoalMetric, number | null>, today?: string): GoalProgress[] {
  return goals.map((g) => goalProgress(g, values[g.metric], today))
}
