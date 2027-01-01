/**
 * Did a change help? Compares the page's Google numbers for the 28 days before
 * it went live with the days after, on the same searches, and against how the
 * whole site moved in the same time. Pure and unit tested.
 */
import type { DailyPoint, QueryPageRow } from '@/lib/growth/search-insights'

export type Outcome = 'too_early' | 'improved' | 'no_change' | 'worse' | 'no_data'

export interface OutcomeResult {
  outcome: Outcome
  detail: string
  /** True once the full 28 days are in: the verdict stops changing and can be acted on. */
  final: boolean
}

const EARLY_DAYS = 14
const FULL_DAYS = 28
/** Too few showings to tell a real move from noise. */
const MIN_IMPRESSIONS = 30
/** Undoing a change needs more proof than praising it. */
const MIN_FOR_WORSE = 80

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Every address Google may list one page under. */
export function pageAddresses(domain: string, path: string): string[] {
  const bare = domain.replace(/^www\./, '')
  const p = path === '/' ? [''] : [path.replace(/\/+$/, '')]
  return [bare, `www.${bare}`].flatMap((h) => p.flatMap((x) => [`https://${h}${x}`, `https://${h}${x}/`]))
}

interface Sum {
  clicks: number
  impressions: number
  weighted: number
}
const zero = (): Sum => ({ clicks: 0, impressions: 0, weighted: 0 })
function add(s: Sum, r: { clicks: number; impressions: number; position: number | null }) {
  s.clicks += r.clicks
  s.impressions += r.impressions
  s.weighted += (r.position ?? 0) * r.impressions
}

const round1 = (n: number) => Math.round(n * 10) / 10
const pct = (n: number) => `${n >= 0 ? '+' : ''}${Math.round(n * 100)}%`

export function judgeOutcome(input: { liveDate: string; rows: QueryPageRow[]; siteDaily: DailyPoint[] }): OutcomeResult {
  const { liveDate, rows, siteDaily } = input
  const latest = siteDaily.reduce<string | null>((m, d) => (m === null || d.date > m ? d.date : m), null)
  const afterFrom = addDays(liveDate, 1)
  const days = latest ? Math.round((Date.parse(latest) - Date.parse(afterFrom)) / 86_400_000) + 1 : 0
  if (days < EARLY_DAYS) return { outcome: 'too_early', detail: `${Math.max(0, days)} of ${FULL_DAYS} days of Google data so far.`, final: false }

  const span = Math.min(days, FULL_DAYS)
  const final = days >= FULL_DAYS
  const after = { from: afterFrom, to: addDays(afterFrom, span - 1) }
  const before = { from: addDays(liveDate, -span), to: addDays(liveDate, -1) }
  const within = (d: string, w: { from: string; to: string }) => d >= w.from && d <= w.to

  const page = { before: zero(), after: zero() }
  const byQuery = new Map<string, { before: Sum; after: Sum }>()
  for (const r of rows) {
    const side = within(r.date, before) ? 'before' : within(r.date, after) ? 'after' : null
    if (!side) continue
    add(page[side], r)
    const q = byQuery.get(r.query) ?? { before: zero(), after: zero() }
    add(q[side], r)
    byQuery.set(r.query, q)
  }
  const site = { before: zero(), after: zero() }
  for (const d of siteDaily) {
    if (within(d.date, before)) add(site.before, d)
    else if (within(d.date, after)) add(site.after, d)
  }

  // The same searches on both sides, so new searches at low positions do not
  // read as a fall. Each is weighted by its showings across both windows.
  let w = 0
  let posBefore = 0
  let posAfter = 0
  let shared = 0
  for (const q of byQuery.values()) {
    if (q.before.impressions === 0 || q.after.impressions === 0) continue
    const weight = q.before.impressions + q.after.impressions
    w += weight
    posBefore += (q.before.weighted / q.before.impressions) * weight
    posAfter += (q.after.weighted / q.after.impressions) * weight
    shared++
  }
  const gained = w > 0 ? (posBefore - posAfter) / w : null

  // How the page moved compared with the site, so a quiet fortnight for the
  // whole site (Christmas) is not blamed on the change.
  const siteMove = site.before.impressions > 0 ? site.after.impressions / site.before.impressions : 1
  const expected = page.before.impressions * siteMove
  const relative = expected > 0 ? page.after.impressions / expected - 1 : null

  const numbers = [
    gained !== null ? `position ${round1(posBefore / w)} to ${round1(posAfter / w)} on ${shared} shared search${shared === 1 ? '' : 'es'}` : null,
    `shown ${page.before.impressions} to ${page.after.impressions}`,
    `visits ${page.before.clicks} to ${page.after.clicks}`,
    relative !== null ? `${pct(relative)} against the site` : null,
  ]
    .filter(Boolean)
    .join(', ')
  const detail = `${span} days each side: ${numbers}.`
  const seen = page.before.impressions + page.after.impressions

  // A page with no history: being shown at all is the first win.
  if (page.before.impressions === 0) {
    if (page.after.impressions >= 10) return { outcome: 'improved', detail, final }
    return { outcome: page.after.impressions === 0 && final ? 'no_change' : 'no_data', detail, final }
  }
  if (seen < MIN_IMPRESSIONS) return { outcome: 'no_data', detail, final }

  const moreVisits = page.after.clicks >= page.before.clicks + 3 && page.after.clicks >= page.before.clicks * 1.2
  const fewerVisits = page.before.clicks >= 3 && page.after.clicks <= page.before.clicks * 0.7
  const up = (gained !== null && gained >= 1) || (relative !== null && relative >= 0.25 && (gained === null || gained > -1)) || moreVisits
  const down =
    seen >= MIN_FOR_WORSE && !moreVisits && gained !== null && gained <= -3 && ((relative !== null && relative <= -0.25) || fewerVisits)
  if (down) return { outcome: 'worse', detail, final }
  if (up && !fewerVisits) return { outcome: 'improved', detail, final }
  return { outcome: 'no_change', detail, final }
}

/** The searches worth aiming a second attempt at: shown most, not yet top 3. */
export function reworkQueries(rows: QueryPageRow[], from: string): string[] {
  const m = new Map<string, Sum>()
  for (const r of rows) {
    if (r.date < from) continue
    const s = m.get(r.query) ?? zero()
    add(s, r)
    m.set(r.query, s)
  }
  return [...m.entries()]
    .filter(([, s]) => s.impressions >= 3 && s.weighted / s.impressions > 3)
    .sort((a, b) => b[1].impressions - a[1].impressions)
    .slice(0, 5)
    .map(([q, s]) => `"${q}" (shown ${s.impressions}, position ${round1(s.weighted / s.impressions)})`)
}

/**
 * What to do with a finished verdict. Only changes automatic SEO made itself
 * are acted on, a second attempt is never followed by a third, and a change
 * is only undone when nothing later was built on the same page.
 */
export function outcomeAction(f: { outcome: Outcome; final: boolean; autoMerged: boolean; isFollowUp: boolean; laterChangeOnPage: boolean }): 'none' | 'rework' | 'undo' {
  if (!f.final || !f.autoMerged) return 'none'
  if (f.outcome === 'worse') return f.laterChangeOnPage ? (f.isFollowUp ? 'none' : 'rework') : 'undo'
  if (f.outcome === 'no_change') return f.isFollowUp || f.laterChangeOnPage ? 'none' : 'rework'
  return 'none'
}
