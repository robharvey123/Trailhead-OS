/**
 * The weekly review and the plan Rob signs off. The Monday routine writes the
 * plan as 'proposed'; nothing in it reaches the fix queue until he signs it
 * off. Pure and unit tested.
 */

export interface PlanReview {
  site_id: string
  worked: string[]
  did_not: string[]
  numbers: string
}
export interface PlanStrategy {
  site_id: string
  focus: string
  why: string
  change: string
}
export interface PlanItem {
  key: string
  site_id: string
  title: string
  detail: string
  evidence: string
  target: string | null
  why: string
  not_before: string | null
  accepted: boolean | null
}
export interface WeeklyPlan {
  id: string
  week_start: string
  status: 'proposed' | 'signed_off' | 'declined'
  headline: string
  review: PlanReview[]
  strategy: PlanStrategy[]
  items: PlanItem[]
  rob_note: string | null
  decided_at: string | null
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : [])
const rows = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [])
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

/** Reads a saved plan. Anything malformed is dropped rather than breaking the page. */
export function parsePlan(raw: Record<string, unknown>): WeeklyPlan {
  const seen = new Set<string>()
  return {
    id: str(raw.id),
    week_start: str(raw.week_start),
    status: raw.status === 'signed_off' || raw.status === 'declined' ? raw.status : 'proposed',
    headline: str(raw.headline),
    review: rows(raw.review).map((r) => ({ site_id: str(r.site_id), worked: list(r.worked), did_not: list(r.did_not), numbers: str(r.numbers) })),
    strategy: rows(raw.strategy).map((r) => ({ site_id: str(r.site_id), focus: str(r.focus), why: str(r.why), change: str(r.change) })),
    items: rows(raw.items)
      .map((r, i) => ({
        key: str(r.key) || `item-${i + 1}`,
        site_id: str(r.site_id),
        title: str(r.title),
        detail: str(r.detail),
        evidence: str(r.evidence),
        target: str(r.target) || null,
        why: str(r.why),
        not_before: isDate(str(r.not_before)) ? str(r.not_before) : null,
        accepted: typeof r.accepted === 'boolean' ? r.accepted : null,
      }))
      .filter((r) => r.title && r.detail && r.site_id && !seen.has(r.key) && seen.add(r.key)),
    rob_note: str(raw.rob_note) || null,
    decided_at: str(raw.decided_at) || null,
  }
}

export interface QueueRow {
  site_id: string
  report_date: string
  rank: number
  title: string
  detail: string
  evidence: string
  target: string | null
  status: 'open' | 'needs_rob'
  source: 'plan'
  plan_id: string
  not_before: string | null
}

/** The ticked items as queue rows. Ranks follow on from what each site already has that day. */
export function planQueueRows(
  plan: WeeklyPlan,
  tickedKeys: string[],
  sites: Array<{ id: string; repo: string | null }>,
  today: string,
  usedRanks: Array<{ site_id: string; rank: number }>
): QueueRow[] {
  const ticked = new Set(tickedKeys)
  const last = new Map<string, number>()
  for (const r of usedRanks) last.set(r.site_id, Math.max(last.get(r.site_id) ?? 0, r.rank))
  return plan.items.flatMap((item) => {
    const site = sites.find((s) => s.id === item.site_id)
    if (!site || !ticked.has(item.key)) return []
    const rank = (last.get(site.id) ?? 0) + 1
    last.set(site.id, rank)
    return [
      {
        site_id: site.id,
        report_date: today,
        rank,
        title: item.title.slice(0, 200),
        detail: item.detail,
        evidence: item.evidence || item.why,
        target: item.target,
        status: site.repo ? ('open' as const) : ('needs_rob' as const),
        source: 'plan' as const,
        plan_id: plan.id,
        not_before: item.not_before,
      },
    ]
  })
}
