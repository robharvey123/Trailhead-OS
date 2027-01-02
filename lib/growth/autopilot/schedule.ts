import { waitsOnRob, type SeoFix } from '@/lib/db/seo-fixes'
import { notIndexed } from './jobs'

/** When automatic SEO builds and what its weekly email says. Pure and unit tested. */

export interface LondonNow {
  hour: number
  /** 0 is Sunday. */
  weekday: number
  today: string
  /** The Monday of this week. */
  monday: string
}

export function londonNow(now: Date): LondonNow {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value])
  )
  const today = `${parts.year}-${parts.month}-${parts.day}`
  const d = new Date(`${today}T00:00:00Z`)
  const weekday = d.getUTCDay()
  d.setUTCDate(d.getUTCDate() - ((weekday + 6) % 7))
  return { hour: Number(parts.hour), weekday, today, monday: d.toISOString().slice(0, 10) }
}

export const MAX_ATTEMPTS = 4
/** One builder run at a time: this long after a run starts, it is taken to have stopped. */
const RUN_LIMIT_MS = 3 * 60 * 60 * 1000

type Buildable = SeoFix & { build_attempts?: number }

/**
 * The fixes to hand the builder now. PRs that need refreshing come first, then
 * the queue in order, taking turns between sites so one long backlog never
 * starves the others. Nothing while a run is still going.
 */
export function buildable(fixes: SeoFix[], recheck: SeoFix[], now: Date, max: number): { picks: SeoFix[]; giveUp: SeoFix[] } {
  const today = londonNow(now).today
  const recent = (iso: string | null) => iso !== null && now.getTime() - Date.parse(iso) < RUN_LIMIT_MS
  const again = new Set(recheck.map((f) => f.id))
  const waiting = (f: SeoFix) => f.status === 'building' || f.status === 'open' || again.has(f.id)
  const running = fixes.some((f) => (waiting(f) && recent(f.requested_at)) || (f.status === 'building' && recent(f.updated_at)))
  if (running) return { picks: [], giveUp: [] }

  const queue = (fixes as Buildable[])
    // 'building' with no run alive was dropped half way, so it goes again.
    .filter((f) => f.site?.repo && !f.hold_reason && (f.status === 'open' || f.status === 'building' || again.has(f.id)))
    .filter((f) => !f.not_before || f.not_before <= today)
  const giveUp = queue.filter((f) => (f.build_attempts ?? 0) >= MAX_ATTEMPTS)
  const order = (a: SeoFix, b: SeoFix) => Number(again.has(b.id)) - Number(again.has(a.id)) || a.report_date.localeCompare(b.report_date) || a.rank - b.rank
  const perSite = new Map<string, SeoFix[]>()
  for (const f of queue.filter((x) => (x.build_attempts ?? 0) < MAX_ATTEMPTS).sort(order)) perSite.set(f.site_id, [...(perSite.get(f.site_id) ?? []), f])
  const picks: SeoFix[] = []
  for (let i = 0; picks.length < max && [...perSite.values()].some((l) => l.length > i); i++) {
    for (const list of perSite.values()) if (list[i] && picks.length < max) picks.push(list[i])
  }
  return { picks, giveUp }
}

export interface AutoEvent {
  kind: string
  detail: string | null
  site_id: string | null
  created_at: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function weeklyEmail(input: {
  sites: Array<{ id: string; name: string; auto_seo: boolean }>
  events: AutoEvent[]
  waiting: Array<Pick<SeoFix, 'status' | 'title' | 'hold_reason' | 'note' | 'site' | 'auto_job'>>
  plan: { headline: string; status: string; items: number } | null
  url: string
}): { subject: string; lines: string[] } {
  const { sites, events, plan, url } = input
  const count = (kind: string, siteId?: string) => events.filter((e) => e.kind === kind && (!siteId || e.site_id === siteId)).length
  const waiting = input.waiting.filter(waitsOnRob)
  const lines: string[] = []
  if (plan?.status === 'proposed') {
    lines.push(`Your plan for the week is ready to sign off: ${plan.headline}`, `${plural(plan.items, 'piece')} of work to approve: ${url}/growth/plan`)
  } else if (plan) lines.push(`This week's plan: ${plan.headline}`)
  else lines.push('This week’s plan did not arrive, so the daily fixes carry on as before.')

  for (const s of sites) {
    const bits = [
      [count('live', s.id), 'went live'],
      [count('undone', s.id), 'undone'],
      [count('result_improved', s.id), 'helped'],
      [count('result_no_change', s.id), 'made no difference'],
      [count('result_worse', s.id), 'hurt'],
    ].filter(([n]) => Number(n) > 0)
    if (!s.auto_seo && bits.length === 0) lines.push(`${s.name}: automatic SEO is off.`)
    else lines.push(`${s.name}: ${bits.length ? bits.map(([n, t]) => `${n} ${t}`).join(', ') : 'no changes this week'}.`)
  }
  for (const e of events.filter((x) => x.kind === 'undone')) lines.push(`Undone: ${e.detail}`)
  if (waiting.length) {
    lines.push(`${plural(waiting.length, 'item')} ${waiting.length === 1 ? 'needs' : 'need'} you: ${url}/growth/fixes`)
    // Pages Google has not picked up come as one line, not one each.
    const pages = waiting.flatMap((w) => notIndexed(w.auto_job).map((p) => `${w.site?.name} ${p}`))
    if (pages.length) lines.push(`Ask Google to index: ${pages.join(', ')}`)
    for (const w of waiting.filter((x) => notIndexed(x.auto_job).length === 0).slice(0, 8)) lines.push(`${w.site?.name}: ${w.title}${w.hold_reason ? ` (${w.hold_reason})` : ''}`)
  }
  const live = count('live')
  return { subject: plan?.status === 'proposed' ? `SEO week: ${live} live, plan to sign off` : `SEO week: ${live} live`, lines }
}
