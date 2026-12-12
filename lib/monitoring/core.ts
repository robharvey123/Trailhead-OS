// Pure monitoring logic: error fingerprints, cron staleness, backup freshness
// and row-count drops. No IO, so every rule here is unit tested.

import { createHash } from 'node:crypto'

export type ProblemLevel = 'critical' | 'warning'

export interface HealthProblem {
  level: ProblemLevel
  area: 'backups' | 'crons' | 'data' | 'errors' | 'config'
  message: string
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const LONG_HEX = /\b[0-9a-f]{16,}\b/gi
const NUMBER = /\b\d+(\.\d+)?\b/g
const QUOTED = /(["'`])(?:(?!\1).){1,200}\1/g

/**
 * The message with ids, numbers and quoted values blanked, so "Invoice
 * 3f2a... not found" and "Invoice 9bc1... not found" count as one error.
 */
export function normaliseErrorMessage(message: string): string {
  return message
    .replace(UUID, '<id>')
    .replace(LONG_HEX, '<hex>')
    .replace(QUOTED, '<value>')
    .replace(NUMBER, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
}

const TOKEN_SEGMENT = /\/(pay|proposal|rfi-link|direct-debit|report|auth\/claim|auth\/accept)\/[^/?#]+/g
const RFI_TOKEN = /\/rfi\/[A-Za-z0-9_-]{43}(?=\/|$)/g

/** Public token routes carry the secret in the path. Strip it (and any query) before storing or emailing. */
export function redactPath(path: string | null | undefined): string | null {
  if (!path) return null
  return path.split('?')[0].replace(TOKEN_SEGMENT, '/$1/[token]').replace(RFI_TOKEN, '/rfi/[token]')
}

/** Dynamic route segments collapse too: /invoices/<uuid> and /invoices/<uuid> are one route. */
export function normaliseRoute(route: string | null | undefined): string {
  if (!route) return ''
  return route.split('?')[0].replace(UUID, '[id]').replace(/\/\d+(?=\/|$)/g, '/[n]')
}

export function errorFingerprint(source: string, route: string | null | undefined, message: string): string {
  return createHash('sha256')
    .update(`${source}|${normaliseRoute(route)}|${normaliseErrorMessage(message)}`)
    .digest('hex')
    .slice(0, 24)
}

export function errorParts(error: unknown): { message: string; stack: string | null; digest: string | null } {
  if (error instanceof Error) {
    const digest = (error as Error & { digest?: unknown }).digest
    return {
      message: error.message || error.name || 'Unknown error',
      stack: error.stack ?? null,
      digest: typeof digest === 'string' ? digest : null,
    }
  }
  if (typeof error === 'string') return { message: error, stack: null, digest: null }
  try {
    return { message: JSON.stringify(error) ?? 'Unknown error', stack: null, digest: null }
  } catch {
    return { message: 'Unknown error', stack: null, digest: null }
  }
}

/**
 * Errors that are not faults: Next's redirect() and notFound() throw on
 * purpose, and a client closing the connection is noise.
 */
export function isIgnorableError(error: unknown): boolean {
  const digest = error && typeof error === 'object' ? (error as { digest?: unknown }).digest : undefined
  if (typeof digest === 'string' && (digest.startsWith('NEXT_REDIRECT') || digest.startsWith('NEXT_HTTP_ERROR_FALLBACK') || digest === 'NEXT_NOT_FOUND' || digest === 'DYNAMIC_SERVER_USAGE')) {
    return true
  }
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return /^(aborted|The user aborted a request\.?|ECONNRESET)$/i.test(message.trim())
}

// ---------------------------------------------------------------------------
// Crons
// ---------------------------------------------------------------------------

const STEP = /^\*\/(\d+)$/
const NUM = /^\d+$/

/**
 * The longest a healthy job should go between runs, in minutes, for the cron
 * expressions vercel.json uses. Unknown shapes get a week, so a new pattern
 * never raises a false alarm; the unit test makes sure every schedule in
 * vercel.json is understood.
 */
export function cronIntervalMinutes(schedule: string): number | null {
  const parts = schedule.trim().split(/\s+/)
  if (parts.length !== 5) return null
  const [min, hour, dom, month, dow] = parts
  if (month !== '*') return null
  const everyDay = dom === '*' && dow === '*'
  if (!everyDay) {
    if (dom === '*' && NUM.test(dow) && NUM.test(min) && NUM.test(hour)) return 7 * 24 * 60
    return null
  }
  if (hour === '*') {
    const step = STEP.exec(min)
    if (step) return Number(step[1])
    if (min === '*') return 1
    if (NUM.test(min)) return 60
    return null
  }
  const hourStep = STEP.exec(hour)
  if (hourStep && NUM.test(min)) return Number(hourStep[1]) * 60
  if (NUM.test(hour) && NUM.test(min)) return 24 * 60
  return null
}

/**
 * Late means it missed two runs in a row plus slack. Frequent jobs get at
 * least two hours, since Vercel can skip a run under load and a single miss is
 * not worth an email.
 */
export function cronGraceMinutes(intervalMinutes: number): number {
  return Math.max(intervalMinutes * 2 + 30, 120)
}

export function cronJobName(path: string): string {
  return path.replace(/^\/api\/cron\//, '').replace(/\/$/, '')
}

export interface CronExpectation {
  job: string
  schedule: string
  intervalMinutes: number
}

export function cronExpectations(crons: { path: string; schedule: string }[]): CronExpectation[] {
  return crons
    .filter((c) => c.path.startsWith('/api/cron/'))
    .map((c) => ({ job: cronJobName(c.path), schedule: c.schedule, intervalMinutes: cronIntervalMinutes(c.schedule) ?? 7 * 24 * 60 }))
}

export interface CronRunRow {
  job: string
  last_started_at: string | null
  last_ok_at: string | null
  last_error_at: string | null
  last_error: string | null
  /** Set when the job is paused on the Build page (column added by the build controls SQL). */
  paused_at?: string | null
}

export interface CronStatus {
  job: string
  schedule: string
  state: 'ok' | 'late' | 'failing' | 'never' | 'paused'
  lastOkAt: string | null
  lastError: string | null
}

const minutesBetween = (a: Date, b: Date) => (a.getTime() - b.getTime()) / 60000

/**
 * One status per scheduled job. `monitoringSince` is when heartbeats started
 * being recorded: a job with no row is only flagged once it has had time to run.
 */
export function evaluateCrons(expected: CronExpectation[], runs: CronRunRow[], now: Date, monitoringSince: Date | null): CronStatus[] {
  const byJob = new Map(runs.map((r) => [r.job, r]))
  return expected.map((e) => {
    const run = byJob.get(e.job)
    const grace = cronGraceMinutes(e.intervalMinutes)
    const base = { job: e.job, schedule: e.schedule, lastOkAt: run?.last_ok_at ?? null, lastError: run?.last_error ?? null }
    // Paused on purpose: never late or never-run, and never emailed about.
    if (run?.paused_at) return { ...base, state: 'paused' }
    if (!run || (!run.last_ok_at && !run.last_error_at)) {
      const waitedLongEnough = monitoringSince ? minutesBetween(now, monitoringSince) > grace : false
      return { ...base, state: waitedLongEnough ? 'never' : 'ok' }
    }
    const lastOk = run.last_ok_at ? new Date(run.last_ok_at) : null
    const lastErr = run.last_error_at ? new Date(run.last_error_at) : null
    if (lastErr && (!lastOk || lastErr > lastOk)) return { ...base, state: 'failing' }
    const lastActivity = lastOk ?? lastErr
    if (lastActivity && minutesBetween(now, lastActivity) > grace) return { ...base, state: 'late' }
    return { ...base, state: 'ok' }
  })
}

export function cronProblems(statuses: CronStatus[]): HealthProblem[] {
  return statuses.flatMap((s): HealthProblem[] => {
    if (s.state === 'failing') return [{ level: 'warning', area: 'crons', message: `${s.job} failed on its last run${s.lastError ? `: ${s.lastError.slice(0, 160)}` : ''}` }]
    if (s.state === 'late') return [{ level: 'warning', area: 'crons', message: `${s.job} has not run since ${s.lastOkAt ?? 'monitoring began'} (schedule ${s.schedule})` }]
    if (s.state === 'never') return [{ level: 'warning', area: 'crons', message: `${s.job} has never reported a run (schedule ${s.schedule})` }]
    return []
  })
}

// ---------------------------------------------------------------------------
// Backups (Supabase Management API: GET /v1/projects/{ref}/database/backups)
// ---------------------------------------------------------------------------

export interface SupabaseBackupList {
  region?: string
  pitr_enabled?: boolean
  walg_enabled?: boolean
  backups?: { status?: string; is_physical_backup?: boolean; inserted_at?: string }[]
}

export interface BackupSummary {
  checked: boolean
  pitrEnabled: boolean
  completedCount: number
  latestCompletedAt: string | null
  ageHours: number | null
}

/** Daily backups run once a day; over 36 hours means at least one was missed. */
export const BACKUP_MAX_AGE_HOURS = 36

export function evaluateBackups(list: SupabaseBackupList | null, now: Date): { summary: BackupSummary; problems: HealthProblem[] } {
  if (!list) {
    return {
      summary: { checked: false, pitrEnabled: false, completedCount: 0, latestCompletedAt: null, ageHours: null },
      problems: [],
    }
  }
  const completed = (list.backups ?? [])
    .filter((b) => (b.status ?? '').toUpperCase() === 'COMPLETED' && b.inserted_at && !Number.isNaN(Date.parse(b.inserted_at)))
    .map((b) => b.inserted_at as string)
    .sort((a, b) => Date.parse(b) - Date.parse(a))
  const latest = completed[0] ?? null
  const ageHours = latest ? Math.round(((now.getTime() - Date.parse(latest)) / 3_600_000) * 10) / 10 : null
  const summary: BackupSummary = {
    checked: true,
    pitrEnabled: !!list.pitr_enabled,
    completedCount: completed.length,
    latestCompletedAt: latest,
    ageHours,
  }
  const problems: HealthProblem[] = []
  if (!latest && !list.pitr_enabled) {
    problems.push({ level: 'critical', area: 'backups', message: 'Supabase reports no completed backups for the database.' })
  } else if (ageHours !== null && ageHours > BACKUP_MAX_AGE_HOURS && !list.pitr_enabled) {
    problems.push({ level: 'critical', area: 'backups', message: `The newest Supabase backup is ${ageHours} hours old (expected under ${BACKUP_MAX_AGE_HOURS}).` })
  }
  const failed = (list.backups ?? []).filter((b) => /FAIL|ERROR/i.test(b.status ?? ''))
  if (failed.length) problems.push({ level: 'warning', area: 'backups', message: `${failed.length} Supabase backup${failed.length === 1 ? '' : 's'} failed in the retention window.` })
  return { summary, problems }
}

// ---------------------------------------------------------------------------
// Row counts
// ---------------------------------------------------------------------------

/** The tables whose rows are money or customers. A sudden drop here means data loss. */
export const WATCHED_TABLES = [
  'invoices',
  'invoice_payments',
  'quotes',
  'expenses',
  'bills',
  'bank_transactions',
  'journals',
  'journal_lines',
  'ledger_accounts',
  'retainers',
  'supplier_payments',
  'contacts',
  'accounts',
  'engagements',
  'projects',
  'time_entries',
  'tasks',
  'profiles',
] as const

/**
 * Flag a table that lost rows since the last check. Most of these tables are
 * append-mostly (deletes are soft), so losing more than 10% or more than 20
 * rows in a day is worth a look; a table emptied completely is critical.
 */
export function compareRowCounts(previous: Record<string, number> | null, current: Record<string, number>): HealthProblem[] {
  if (!previous) return []
  const problems: HealthProblem[] = []
  for (const [table, before] of Object.entries(previous)) {
    const after = current[table]
    if (after === undefined) {
      if (before > 0) problems.push({ level: 'critical', area: 'data', message: `Table ${table} is missing (had ${before} rows at the last check).` })
      continue
    }
    const lost = before - after
    if (lost <= 0) continue
    if (after === 0) {
      problems.push({ level: 'critical', area: 'data', message: `Table ${table} is now empty (had ${before} rows at the last check).` })
    } else if (lost > 20 || lost / before > 0.1) {
      problems.push({ level: 'warning', area: 'data', message: `Table ${table} dropped from ${before} to ${after} rows since the last check.` })
    }
  }
  return problems
}

export function healthIsOk(problems: HealthProblem[]): boolean {
  return problems.length === 0
}

/** Critical first, then by area, so the email leads with what matters. */
export function sortProblems(problems: HealthProblem[]): HealthProblem[] {
  const rank = (p: HealthProblem) => (p.level === 'critical' ? 0 : 1)
  return [...problems].sort((a, b) => rank(a) - rank(b) || a.area.localeCompare(b.area))
}
