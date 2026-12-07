/**
 * Pure helpers behind the engagements list and the engagement page: which tab a
 * row sits in, how its hours and term read, and what needs attention. No I/O,
 * so the rules are unit-tested (view.test.ts).
 */
import type { EngagementStatus } from '@/lib/types'

export type EngagementTab = 'active' | 'paused' | 'ended' | 'all'

export const ENGAGEMENT_TABS: Array<{ value: EngagementTab; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Draft & paused' },
  { value: 'ended', label: 'Ended' },
  { value: 'all', label: 'All' },
]

export function engagementTabFor(status: EngagementStatus | string): Exclude<EngagementTab, 'all'> {
  if (status === 'Active') return 'active'
  if (status === 'Draft' || status === 'Paused') return 'paused'
  return 'ended'
}

/** Status pill tone (status-<tone> classes). */
export const ENGAGEMENT_STATUS_TONE: Record<string, 'green' | 'amber' | 'grey' | 'accent' | 'red'> = {
  Active: 'green',
  Draft: 'grey',
  Paused: 'amber',
  Completed: 'accent',
  Terminated: 'grey',
}

export type Tone = 'ok' | 'soon' | 'late' | 'muted'

/** Days from `today` to a date-only string; positive is in the future. */
export function daysBetween(today: string, d: string | null | undefined): number | null {
  if (!d) return null
  return Math.round((Date.parse(`${d.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}

export function shortDate(d: string | null | undefined, opts: { year?: boolean } = {}): string {
  if (!d) return ''
  return new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(opts.year === false ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  })
}

/** How the hours allowance reads: tone for the figure, and the bar fill (0 to 100). */
export function hoursState(used: number, included: number | null): { pct: number | null; tone: Tone; label: string } {
  const usedLabel = `${fmtHours(used)}h`
  if (included == null || included <= 0) return { pct: null, tone: 'muted', label: usedLabel }
  const pct = Math.round((used / included) * 100)
  const tone: Tone = pct > 100 ? 'late' : pct >= 80 ? 'soon' : 'ok'
  return { pct, tone, label: `${fmtHours(used)} / ${fmtHours(included)}h` }
}

export function fmtHours(h: number): string {
  const r = Math.round(h * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/**
 * The term column: when it ends, and the notice date if one is coming up.
 * Notice inside 14 days is late (act now), inside 45 days is soon.
 */
export function termState(
  e: { status: string; end_date: string | null; notice_date?: string | null; auto_renews: boolean; renewal_term_months: number | null },
  today: string
): { label: string; note: string | null; tone: Tone } {
  const ended = e.status === 'Completed' || e.status === 'Terminated'
  if (!e.end_date) return { label: 'Rolling', note: null, tone: 'muted' }
  const label = ended ? `Ended ${shortDate(e.end_date)}` : `Ends ${shortDate(e.end_date)}`
  if (ended) return { label, note: null, tone: 'muted' }
  const notice = daysBetween(today, e.notice_date)
  if (notice !== null && notice >= 0 && notice <= 45) {
    return {
      label,
      note: notice === 0 ? 'Notice due today' : `Notice due in ${notice} day${notice === 1 ? '' : 's'}`,
      tone: notice <= 14 ? 'late' : 'soon',
    }
  }
  if (notice !== null && notice < 0 && e.auto_renews) {
    return { label, note: `Renews for ${e.renewal_term_months ?? 12} months`, tone: 'muted' }
  }
  const end = daysBetween(today, e.end_date)
  if (end !== null && end < 0) return { label, note: 'Past end date', tone: 'soon' }
  return { label, note: e.auto_renews ? 'Auto-renews' : null, tone: 'muted' }
}

export type AttentionItem = { key: string; text: string; tone: Tone; action?: { label: string; tab?: string; href?: string } }

/**
 * What needs Rob on an engagement, most urgent first. Shared by the list's
 * "Needs attention" card and the engagement overview.
 */
export function attentionFor(
  input: {
    status: string
    end_date: string | null
    notice_date?: string | null
    auto_renews: boolean
    renewal_term_months: number | null
    hoursUsed: number
    hoursIncluded: number | null
    overageThreshold: number | null
    feesToInvoice: number
    feesToInvoiceLabel?: string
    openApprovals: number
    overdueInvoices: number
  },
  today: string
): AttentionItem[] {
  const out: AttentionItem[] = []
  if (input.status === 'Completed' || input.status === 'Terminated') return out
  const term = termState(input, today)
  if (term.note && (term.tone === 'late' || term.tone === 'soon')) {
    out.push({ key: 'notice', text: term.note, tone: term.tone, action: { label: 'Review term', tab: 'details' } })
  }
  if (input.hoursIncluded != null && input.hoursUsed > input.hoursIncluded) {
    const over = input.hoursUsed - input.hoursIncluded
    const past = over > (input.overageThreshold ?? 0)
    out.push({
      key: 'hours',
      text: `${fmtHours(over)}h over the ${fmtHours(input.hoursIncluded)}h allowance`,
      tone: past ? 'late' : 'soon',
      action: past ? { label: 'Request approval', tab: 'team' } : { label: 'See time', tab: 'time' },
    })
  }
  if (input.overdueInvoices > 0) {
    out.push({
      key: 'overdue',
      text: `${input.overdueInvoices} invoice${input.overdueInvoices === 1 ? '' : 's'} overdue`,
      tone: 'late',
      action: { label: 'Chase', href: '/invoicing?status=overdue' },
    })
  }
  if (input.feesToInvoice > 0) {
    out.push({
      key: 'fees',
      text: `${input.feesToInvoice} Tier 1 fee${input.feesToInvoice === 1 ? '' : 's'} to invoice${input.feesToInvoiceLabel ? ` (${input.feesToInvoiceLabel})` : ''}`,
      tone: 'soon',
      action: { label: 'Raise invoice', tab: 'tier1' },
    })
  }
  if (input.openApprovals > 0) {
    out.push({
      key: 'approvals',
      text: `${input.openApprovals} approval request${input.openApprovals === 1 ? '' : 's'} waiting`,
      tone: 'soon',
      action: { label: 'Open', tab: 'team' },
    })
  }
  return out
}

/** Engagement page tabs. Old ?tab= names (from bookmarks and the hours report) map onto them. */
export const ENGAGEMENT_PAGE_TABS = ['overview', 'time', 'tasks', 'tier1', 'documents', 'activity', 'team', 'details'] as const
export type EngagementPageTab = (typeof ENGAGEMENT_PAGE_TABS)[number]

const LEGACY_TAB: Record<string, EngagementPageTab> = {
  overview: 'overview',
  time: 'time',
  tasks: 'tasks',
  timeline: 'activity',
  activity: 'activity',
  contributors: 'team',
  team: 'team',
  approvals: 'team',
  'tier 1': 'tier1',
  tier1: 'tier1',
  milestones: 'tier1',
  projects: 'overview',
  'weekly updates': 'documents',
  documents: 'documents',
  'information requests': 'documents',
  details: 'details',
  settings: 'details',
}

export function resolveEngagementTab(raw: string | null | undefined): EngagementPageTab {
  if (!raw) return 'overview'
  return LEGACY_TAB[raw.trim().toLowerCase()] ?? 'overview'
}

/** Per-currency sums. Never adds money across currencies. */
export function sumByCurrency(items: Array<{ amount: number | null; currency: string | null }>): Array<{ currency: string; amount: number }> {
  const m = new Map<string, number>()
  for (const i of items) {
    if (i.amount == null) continue
    const c = i.currency || 'GBP'
    m.set(c, (m.get(c) ?? 0) + i.amount)
  }
  return [...m.entries()]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => (a.currency === 'GBP' ? -1 : b.currency === 'GBP' ? 1 : b.amount - a.amount))
}
