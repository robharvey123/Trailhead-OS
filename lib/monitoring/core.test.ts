import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import vercelConfig from '@/vercel.json'
import {
  compareRowCounts,
  cronExpectations,
  cronIntervalMinutes,
  cronProblems,
  errorFingerprint,
  evaluateBackups,
  evaluateCrons,
  isIgnorableError,
  normaliseErrorMessage,
  redactPath,
  sortProblems,
} from './core'

const NOW = new Date('2026-12-08T07:00:00Z')
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString()
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString()

describe('error fingerprints', () => {
  it('groups the same error with different ids and numbers', () => {
    const a = errorFingerprint('request', '/invoices/3f2a1c9e-1111-4222-8333-444455556666', 'Invoice 3f2a1c9e-1111-4222-8333-444455556666 not found (row 12)')
    const b = errorFingerprint('request', '/invoices/9bc1aa00-1111-4222-8333-444455556666', 'Invoice 9bc1aa00-1111-4222-8333-444455556666 not found (row 99)')
    expect(a).toBe(b)
  })

  it('keeps different errors and different routes apart', () => {
    expect(errorFingerprint('request', '/books', 'boom')).not.toBe(errorFingerprint('request', '/books', 'bang'))
    expect(errorFingerprint('request', '/books', 'boom')).not.toBe(errorFingerprint('request', '/bank', 'boom'))
    expect(errorFingerprint('cron', 'revolut-sync', 'boom')).not.toBe(errorFingerprint('request', 'revolut-sync', 'boom'))
  })

  it('blanks quoted values', () => {
    expect(normaliseErrorMessage('duplicate key "TH-0027" on row 4')).toBe('duplicate key <value> on row <n>')
  })

  it('ignores redirects, notFound and aborted requests', () => {
    expect(isIgnorableError(Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/login;307;' }))).toBe(true)
    expect(isIgnorableError(Object.assign(new Error('x'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }))).toBe(true)
    expect(isIgnorableError(new Error('aborted'))).toBe(true)
    expect(isIgnorableError(new Error('relation "invoices" does not exist'))).toBe(false)
  })
})

describe('redactPath', () => {
  it('strips client tokens and queries before anything is stored or emailed', () => {
    expect(redactPath('/pay/abcDEF123_secret')).toBe('/pay/[token]')
    expect(redactPath('/api/pay/abcDEF123/checkout')).toBe('/api/pay/[token]/checkout')
    expect(redactPath('/proposal/xyz?ref=email')).toBe('/proposal/[token]')
    expect(redactPath(`/rfi/${'a'.repeat(43)}`)).toBe('/rfi/[token]')
    expect(redactPath('/rfi/new')).toBe('/rfi/new')
    expect(redactPath('/books/vat?period=2026-Q3')).toBe('/books/vat')
    expect(redactPath(null)).toBeNull()
  })
})

describe('cron schedules', () => {
  it('reads the shapes vercel.json uses', () => {
    expect(cronIntervalMinutes('*/5 * * * *')).toBe(5)
    expect(cronIntervalMinutes('20 * * * *')).toBe(60)
    expect(cronIntervalMinutes('30 6 * * *')).toBe(1440)
    expect(cronIntervalMinutes('0 */6 * * *')).toBe(360)
    expect(cronIntervalMinutes('0 9 * * 1')).toBe(10080)
    expect(cronIntervalMinutes('nonsense')).toBeNull()
  })

  it('understands every schedule in vercel.json', () => {
    for (const c of vercelConfig.crons) expect(cronIntervalMinutes(c.schedule), c.path).not.toBeNull()
  })

  it('has a route file for every scheduled cron, and every cron route reports a heartbeat', () => {
    const root = join(__dirname, '..', '..')
    for (const c of vercelConfig.crons) {
      expect(existsSync(join(root, 'app', c.path, 'route.ts')), c.path).toBe(true)
    }
    const cronDir = join(root, 'app', 'api', 'cron')
    for (const job of readdirSync(cronDir)) {
      const src = readFileSync(join(cronDir, job, 'route.ts'), 'utf8')
      expect(src, job).toContain(`withCronMonitor('${job}', handler)`)
      expect(src, job).not.toMatch(/export async function GET/)
    }
  })
})

describe('evaluateCrons', () => {
  const expected = cronExpectations([
    { path: '/api/cron/gmail-sync', schedule: '*/5 * * * *' },
    { path: '/api/cron/books-reports', schedule: '30 6 * * *' },
  ])
  const run = (job: string, ok: string | null, err: string | null = null, msg: string | null = null) => ({
    job,
    last_started_at: ok ?? err,
    last_ok_at: ok,
    last_error_at: err,
    last_error: msg,
  })

  it('is healthy when each job ran within its window', () => {
    const s = evaluateCrons(expected, [run('gmail-sync', minsAgo(4)), run('books-reports', hoursAgo(20))], NOW, new Date(hoursAgo(72)))
    expect(s.map((x) => x.state)).toEqual(['ok', 'ok'])
    expect(cronProblems(s)).toEqual([])
  })

  it('flags a job that stopped running', () => {
    const s = evaluateCrons(expected, [run('gmail-sync', hoursAgo(3)), run('books-reports', hoursAgo(60))], NOW, new Date(hoursAgo(72)))
    expect(s.map((x) => x.state)).toEqual(['late', 'late'])
  })

  it('gives a five-minute job two hours before calling it late', () => {
    const s = evaluateCrons(expected.slice(0, 1), [run('gmail-sync', minsAgo(90))], NOW, null)
    expect(s[0].state).toBe('ok')
  })

  it('flags a job whose last run failed', () => {
    const s = evaluateCrons(expected.slice(0, 1), [run('gmail-sync', minsAgo(10), minsAgo(5), 'token expired')], NOW, null)
    expect(s[0].state).toBe('failing')
    expect(cronProblems(s)[0].message).toContain('token expired')
  })

  it('recovers once a later run succeeds', () => {
    const s = evaluateCrons(expected.slice(0, 1), [run('gmail-sync', minsAgo(1), minsAgo(5), 'blip')], NOW, null)
    expect(s[0].state).toBe('ok')
  })

  it('only flags a job with no heartbeat once monitoring has run long enough', () => {
    expect(evaluateCrons(expected, [], NOW, null).map((x) => x.state)).toEqual(['ok', 'ok'])
    expect(evaluateCrons(expected, [], NOW, new Date(hoursAgo(1))).map((x) => x.state)).toEqual(['ok', 'ok'])
    expect(evaluateCrons(expected, [], NOW, new Date(hoursAgo(80))).map((x) => x.state)).toEqual(['never', 'never'])
  })
})

describe('evaluateBackups', () => {
  it('is fine with a backup from last night', () => {
    const r = evaluateBackups({ pitr_enabled: false, backups: [{ status: 'COMPLETED', inserted_at: hoursAgo(5) }, { status: 'COMPLETED', inserted_at: hoursAgo(29) }] }, NOW)
    expect(r.problems).toEqual([])
    expect(r.summary).toMatchObject({ checked: true, completedCount: 2, latestCompletedAt: hoursAgo(5), ageHours: 5 })
  })

  it('is critical when the newest backup is over 36 hours old', () => {
    const r = evaluateBackups({ backups: [{ status: 'COMPLETED', inserted_at: hoursAgo(50) }] }, NOW)
    expect(r.problems[0]).toMatchObject({ level: 'critical', area: 'backups' })
  })

  it('is critical when there are no backups at all', () => {
    expect(evaluateBackups({ backups: [] }, NOW).problems[0].level).toBe('critical')
  })

  it('ignores in-progress backups when judging freshness and reports failures', () => {
    const r = evaluateBackups({ backups: [{ status: 'PENDING', inserted_at: hoursAgo(1) }, { status: 'FAILED', inserted_at: hoursAgo(2) }, { status: 'COMPLETED', inserted_at: hoursAgo(40) }] }, NOW)
    expect(r.summary.latestCompletedAt).toBe(hoursAgo(40))
    expect(r.problems.map((p) => p.level)).toEqual(['critical', 'warning'])
  })

  it('trusts point-in-time recovery over daily backups', () => {
    expect(evaluateBackups({ pitr_enabled: true, backups: [] }, NOW).problems).toEqual([])
  })

  it('reports nothing when the check is not set up', () => {
    const r = evaluateBackups(null, NOW)
    expect(r.summary.checked).toBe(false)
    expect(r.problems).toEqual([])
  })
})

describe('compareRowCounts', () => {
  it('stays quiet on growth and small trims', () => {
    expect(compareRowCounts({ invoices: 29, tasks: 151 }, { invoices: 31, tasks: 148 })).toEqual([])
  })

  it('warns on a big drop', () => {
    const p = compareRowCounts({ bank_transactions: 399 }, { bank_transactions: 300 })
    expect(p[0]).toMatchObject({ level: 'warning', area: 'data' })
  })

  it('warns on a proportional drop in a small table', () => {
    expect(compareRowCounts({ invoices: 29 }, { invoices: 25 })[0].level).toBe('warning')
  })

  it('is critical when a table is emptied or vanishes', () => {
    const p = compareRowCounts({ journals: 120, invoices: 29 }, { journals: 0 })
    expect(p.map((x) => x.level)).toEqual(['critical', 'critical'])
  })

  it('has nothing to compare on the first run', () => {
    expect(compareRowCounts(null, { invoices: 1 })).toEqual([])
  })
})

describe('sortProblems', () => {
  it('puts critical first', () => {
    const sorted = sortProblems([
      { level: 'warning', area: 'crons', message: 'a' },
      { level: 'critical', area: 'data', message: 'b' },
    ])
    expect(sorted[0].level).toBe('critical')
  })
})
