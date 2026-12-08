import { gzipSync, strToU8 } from 'fflate'
import vercelConfig from '@/vercel.json'
import { createAdminClient as createServiceClient } from '@/lib/supabase/admin'
import { sendAlertEmail } from './alert'
import {
  WATCHED_TABLES,
  compareRowCounts,
  cronExpectations,
  cronProblems,
  evaluateBackups,
  evaluateCrons,
  sortProblems,
  type BackupSummary,
  type CronRunRow,
  type CronStatus,
  type HealthProblem,
  type SupabaseBackupList,
} from './core'

/** The project ref is the subdomain of the Supabase URL, unless SUPABASE_PROJECT_REF says otherwise. */
export function supabaseProjectRef(): string | null {
  if (process.env.SUPABASE_PROJECT_REF) return process.env.SUPABASE_PROJECT_REF
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const m = url ? /^https:\/\/([a-z0-9]+)\.supabase\.co/i.exec(url) : null
  return m ? m[1] : null
}

/**
 * Backups from the Supabase Management API. Needs SUPABASE_ACCESS_TOKEN (a
 * personal access token from supabase.com/dashboard/account/tokens). Returns
 * null with a note when it is not set up, so a missing token never pages Rob.
 */
async function fetchBackups(): Promise<{ list: SupabaseBackupList | null; note: string | null; problem: HealthProblem | null }> {
  const token = process.env.SUPABASE_ACCESS_TOKEN
  const ref = supabaseProjectRef()
  if (!token || !ref) return { list: null, note: 'Backup check is off: add SUPABASE_ACCESS_TOKEN in Vercel to turn it on.', problem: null }
  try {
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/backups`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
    if (!res.ok) {
      return {
        list: null,
        note: null,
        problem: { level: 'warning', area: 'backups', message: `Could not read Supabase backups (HTTP ${res.status}). Check SUPABASE_ACCESS_TOKEN is still valid.` },
      }
    }
    return { list: (await res.json()) as SupabaseBackupList, note: null, problem: null }
  } catch (err) {
    return { list: null, note: null, problem: { level: 'warning', area: 'backups', message: `Could not reach the Supabase API: ${err instanceof Error ? err.message : String(err)}` } }
  }
}

export interface HealthReport {
  ok: boolean
  problems: HealthProblem[]
  notes: string[]
  backups: BackupSummary
  rowCounts: Record<string, number>
  crons: CronStatus[]
  openErrors: number
}

export async function runHealthCheck(now = new Date()): Promise<HealthReport> {
  const supabase = createServiceClient()
  const notes: string[] = []
  const problems: HealthProblem[] = []

  const [backupResult, countsResult, runsResult, lastCheckResult, firstCheckResult, errorsResult] = await Promise.all([
    fetchBackups(),
    supabase.rpc('health_row_counts', { p_tables: [...WATCHED_TABLES] }),
    supabase.from('cron_runs').select('job, last_started_at, last_ok_at, last_error_at, last_error'),
    supabase.from('health_checks').select('row_counts').order('checked_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('health_checks').select('checked_at').order('checked_at', { ascending: true }).limit(1).maybeSingle(),
    supabase.from('app_errors').select('id', { count: 'exact', head: true }).is('resolved_at', null).gte('last_seen_at', new Date(now.getTime() - 86_400_000).toISOString()),
  ])

  if (countsResult.error || runsResult.error) {
    problems.push({
      level: 'critical',
      area: 'config',
      message: `Health tables are not readable: ${(countsResult.error ?? runsResult.error)?.message}. Run supabase/migrations/20261208200000_reliability.sql.`,
    })
  }

  // Backups
  const { summary: backups, problems: backupProblems } = evaluateBackups(backupResult.list, now)
  if (backupResult.note) notes.push(backupResult.note)
  if (backupResult.problem) problems.push(backupResult.problem)
  problems.push(...backupProblems)

  // Data: rows lost since the last check
  const rowCounts = (countsResult.data ?? {}) as Record<string, number>
  const previous = (lastCheckResult.data?.row_counts ?? null) as Record<string, number> | null
  problems.push(...compareRowCounts(previous && Object.keys(previous).length ? previous : null, rowCounts))

  // Crons
  const expected = cronExpectations(vercelConfig.crons)
  const monitoringSince = firstCheckResult.data?.checked_at ? new Date(firstCheckResult.data.checked_at) : null
  const crons = evaluateCrons(expected, (runsResult.data ?? []) as CronRunRow[], now, monitoringSince)
  problems.push(...cronProblems(crons))

  // Config that silently disables alerting
  if (!process.env.RESEND_API_KEY) problems.push({ level: 'warning', area: 'config', message: 'RESEND_API_KEY is not set, so no alert emails can be sent.' })
  if (!process.env.CRON_SECRET) problems.push({ level: 'critical', area: 'config', message: 'CRON_SECRET is not set: every cron rejects Vercel.' })

  const sorted = sortProblems(problems)
  const report: HealthReport = {
    ok: sorted.length === 0,
    problems: sorted,
    notes,
    backups,
    rowCounts,
    crons,
    openErrors: errorsResult.count ?? 0,
  }

  await supabase.from('health_checks').insert({
    checked_at: now.toISOString(),
    ok: report.ok,
    problems: report.problems,
    backups: report.backups,
    row_counts: rowCounts,
    crons,
  })
  return report
}

export function healthEmailLines(report: HealthReport, weekly: boolean): string[] {
  const lines: string[] = []
  if (report.ok) lines.push(weekly ? 'Weekly check: everything is healthy.' : 'Everything is healthy.')
  else lines.push(`${report.problems.length} problem${report.problems.length === 1 ? '' : 's'} found:`)
  for (const p of report.problems) lines.push(`${p.level === 'critical' ? 'CRITICAL' : 'Warning'} (${p.area}): ${p.message}`)
  const b = report.backups
  lines.push(
    b.checked
      ? `Backups: newest completed ${b.latestCompletedAt ?? 'none'}${b.ageHours !== null ? ` (${b.ageHours}h ago)` : ''}, ${b.completedCount} in the retention window${b.pitrEnabled ? ', point-in-time recovery on' : ''}.`
      : 'Backups: not checked.'
  )
  const okCrons = report.crons.filter((c) => c.state === 'ok').length
  lines.push(`Cron jobs: ${okCrons} of ${report.crons.length} healthy.`)
  if (report.openErrors) lines.push(`Errors in the last 24 hours not yet resolved: ${report.openErrors}.`)
  const counts = Object.entries(report.rowCounts).map(([t, n]) => `${t} ${n}`).join(', ')
  if (counts) lines.push(`Rows: ${counts}.`)
  lines.push(...report.notes)
  if (weekly) lines.push('You get this every Monday even when all is well. If it stops arriving, the health check itself has stopped.')
  return lines
}

/** Tables copied off-site each week. Secrets (tokens, bank connections) are left out on purpose. */
export const EXPORT_TABLES = [
  ...WATCHED_TABLES,
  'os_company_settings',
  'bank_accounts',
  'bank_rules',
  'invoice_events',
  'retainer_lines',
  'payroll_employees',
  'user_modules',
  'user_products',
] as const

/**
 * Off-site copy: every business table as gzipped JSON, emailed to
 * OFFSITE_EXPORT_EMAIL. Supabase's own backups die with the project; this
 * copy does not. Off unless that variable is set.
 */
export async function sendOffsiteExport(now = new Date()): Promise<{ sent: boolean; tables: number; bytes: number; skipped?: string }> {
  const to = process.env.OFFSITE_EXPORT_EMAIL
  if (!to) return { sent: false, tables: 0, bytes: 0, skipped: 'OFFSITE_EXPORT_EMAIL not set' }
  const supabase = createServiceClient()
  const dump: Record<string, unknown[]> = {}
  const missing: string[] = []
  for (const table of EXPORT_TABLES) {
    const rows: unknown[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from(table).select('*').range(from, from + 999)
      if (error) {
        missing.push(table)
        break
      }
      rows.push(...(data ?? []))
      if (!data || data.length < 1000) break
    }
    if (!missing.includes(table)) dump[table] = rows
  }
  const json = JSON.stringify({ exported_at: now.toISOString(), tables: dump })
  const gz = Buffer.from(gzipSync(strToU8(json), { level: 9 }))
  const day = now.toISOString().slice(0, 10)
  const counts = Object.entries(dump).map(([t, r]) => `${t} ${r.length}`).join(', ')
  const sent = await sendAlertEmail(
    `Weekly data export ${day}`,
    [
      `Attached: trailhead-os-${day}.json.gz, ${Object.keys(dump).length} tables, ${Math.round(gz.length / 1024)} KB compressed.`,
      `Rows: ${counts}.`,
      ...(missing.length ? [`Not exported (table missing or unreadable): ${missing.join(', ')}.`] : []),
      'Keep this email. It is an off-site copy of the money and customer tables, separate from Supabase.',
    ],
    { to, attachments: [{ filename: `trailhead-os-${day}.json.gz`, content: gz }] }
  )
  return { sent, tables: Object.keys(dump).length, bytes: gz.length }
}
