import type { Risk } from '@/lib/agents/risk-policy'
import type { AgentStatus, ApprovalStatus, Department, MetricUnit, PermissionLevel, Rag, RunStatus } from '@/lib/agents/types'

/** Labels and formatting for the /agents pages. Pure, safe in client components. */

export const DEPARTMENT_LABEL: Record<Department, string> = {
  prospecting: 'Prospecting',
  outreach: 'Outreach',
  finance: 'Finance',
  build: 'Build',
  research: 'Research',
}

export const PRODUCT_LABEL: Record<string, string> = {
  trailhead: 'Trailhead',
  'engineer-os': 'Engineer OS',
  'mvp-cricket': 'MVP Cricket',
  'mvp-golf': 'MVP Golf',
  consulting: 'Consulting',
}

export const PERMISSION_LABEL: Record<PermissionLevel, string> = {
  read_only: 'Read only',
  draft: 'Draft, all approved',
  auto_low_risk: 'Auto low risk',
}

export const STATUS_TONE: Record<AgentStatus, string> = {
  active: 'status-green',
  paused: 'status-amber',
  retired: 'status-grey',
}

export const RUN_STATUS: Record<RunStatus, { label: string; tone: string }> = {
  running: { label: 'Running', tone: 'status-accent' },
  succeeded: { label: 'Succeeded', tone: 'status-green' },
  failed: { label: 'Failed', tone: 'status-red' },
  needs_approval: { label: 'Needs approval', tone: 'status-amber' },
  cancelled: { label: 'Cancelled', tone: 'status-grey' },
}

export const APPROVAL: Record<ApprovalStatus, { label: string; tone: string }> = {
  pending: { label: 'Pending', tone: 'status-amber' },
  approved: { label: 'Approved', tone: 'status-green' },
  rejected: { label: 'Rejected', tone: 'status-red' },
  auto_approved: { label: 'Auto approved', tone: 'status-emerald' },
  expired: { label: 'Expired', tone: 'status-grey' },
}

export const RISK: Record<Risk, { label: string; tone: string }> = {
  low: { label: 'Low', tone: 'status-grey' },
  outbound: { label: 'Outbound', tone: 'status-amber' },
  money: { label: 'Money', tone: 'status-red' },
}

export const RAG_DOT: Record<Rag, string> = {
  green: 'bg-[var(--green-strong)]',
  amber: 'bg-[var(--amber-strong)]',
  red: 'bg-[var(--red-strong)]',
  grey: 'bg-[var(--grey-strong)]',
}

const gbpFormat = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function gbp(value: number | null | undefined): string {
  return gbpFormat.format(Number(value ?? 0))
}

export function metricValue(value: number | null | undefined, unit: MetricUnit): string {
  if (value === null || value === undefined) return 'no data'
  const n = Math.round(value * 10) / 10
  switch (unit) {
    case 'percent':
      return `${n}%`
    case 'gbp':
      return gbp(value)
    case 'hours':
      return `${n}h`
    case 'days':
      return `${n} ${n === 1 ? 'day' : 'days'}`
    default:
      return String(n)
  }
}

export function signedDelta(delta: number | null, unit: MetricUnit): string {
  if (delta === null) return ''
  if (delta === 0) return 'no change'
  const sign = delta > 0 ? '+' : '-'
  const abs = Math.abs(delta)
  return `${sign}${unit === 'gbp' ? gbp(abs) : metricValue(abs, unit).replace(/ days?$/, 'd')}`
}

/** "3 min ago", "2 h ago", "4 days ago", or a date. */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'Never'
  const diff = now - new Date(iso).getTime()
  const mins = Math.round(diff / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'} ago`
  return londonDateTime(iso)
}

/** Time left until an instant: "2 days 4 h", "35 min", or "Expired". */
export function timeLeft(iso: string, now: number = Date.now()): string {
  const diff = new Date(iso).getTime() - now
  if (diff <= 0) return 'Expired'
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return `${mins} min`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'} ${hours % 24} h`
}

export function londonDateTime(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))
}

/** "13:30", London time. */
export function londonTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
}

export function duration(start: string, end: string | null): string {
  if (!end) return ''
  const secs = Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000))
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m ${secs % 60}s`
  return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

export function weekLabel(weekStart: string): string {
  const d = new Date(`${weekStart}T12:00:00Z`)
  return `w/c ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d)}`
}

/** Pretty JSON for a <pre>. Always a string, so React escapes it. */
export function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null, null, 2)
  } catch {
    return String(value)
  }
}
