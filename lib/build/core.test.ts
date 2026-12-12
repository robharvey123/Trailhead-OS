import { describe, expect, it } from 'vitest'
import vercelConfig from '@/vercel.json'
import {
  checkRollup,
  costTotals,
  envChecklist,
  fxRates,
  httpProblem,
  isKnownJob,
  looksBillingLocked,
  parseServiceForm,
  productionPicture,
  summariseAdvisors,
  toDeployment,
  type Deployment,
} from './core'
import { evaluateCrons } from '@/lib/monitoring/core'

const dep = (id: string, minsAgo: number, over: Partial<Deployment> = {}): Deployment => ({
  id,
  url: null,
  state: 'READY',
  production: true,
  createdAt: new Date(Date.UTC(2026, 11, 12, 12) - minsAgo * 60000).toISOString(),
  sha: null,
  branch: 'main',
  message: id,
  creator: null,
  inspectorUrl: null,
  rollbackCandidate: true,
  ...over,
})

describe('toDeployment', () => {
  it('maps the Vercel list shape and keeps only the first line of the commit', () => {
    const d = toDeployment({ uid: 'dpl_a', url: 'x.vercel.app', state: 'READY', target: 'production', created: 0, meta: { githubCommitMessage: 'Leads (#89)\n\nbody', githubCommitSha: 'abc' } })
    expect(d).toMatchObject({ id: 'dpl_a', url: 'https://x.vercel.app', state: 'READY', production: true, message: 'Leads (#89)', sha: 'abc' })
  })
  it('drops rows with no id and marks odd states unknown', () => {
    expect(toDeployment({})).toBeNull()
    expect(toDeployment({ id: 'dpl_b', state: 'weird' })?.state).toBe('UNKNOWN')
    expect(toDeployment({ id: 'dpl_c' })?.message).toBe('Manual deploy')
  })
})

describe('productionPicture', () => {
  it('offers redeploy on live and rollback on older ready builds', () => {
    const p = productionPicture([dep('old', 60), dep('live', 10), dep('failed', 30, { state: 'ERROR' })], 'live')
    expect(p.rolledBack).toBe(false)
    expect(p.rows.map((r) => [r.id, r.actions])).toEqual([
      ['live', ['redeploy']],
      ['failed', []],
      ['old', ['rollback']],
    ])
  })
  it('spots a rollback and offers promote on the newer build', () => {
    const p = productionPicture([dep('newer', 5), dep('live', 60)], 'live')
    expect(p.rolledBack).toBe(true)
    expect(p.newestReady?.id).toBe('newer')
    expect(p.rows.find((r) => r.id === 'newer')?.actions).toEqual(['promote'])
  })
  it('does not count a newer build that is still building as rolled back', () => {
    expect(productionPicture([dep('b', 1, { state: 'BUILDING' }), dep('live', 60)], 'live').rolledBack).toBe(false)
  })
  it('skips rollback on builds Vercel says it cannot roll back to', () => {
    const p = productionPicture([dep('live', 1), dep('old', 60, { rollbackCandidate: false })], 'live')
    expect(p.rows[1].actions).toEqual([])
  })
})

describe('checkRollup', () => {
  it('fails on any failure, pends while running, passes when all done', () => {
    expect(checkRollup([])).toBe('none')
    expect(checkRollup([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'failure' }])).toBe('failing')
    expect(checkRollup([{ status: 'completed', conclusion: 'success' }, { status: 'in_progress', conclusion: null }])).toBe('pending')
    expect(checkRollup([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'skipped' }])).toBe('passing')
  })
})

describe('looksBillingLocked', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 11, 8, 10, 0, s)).toISOString()
  it('flags runs that all failed within seconds', () => {
    expect(looksBillingLocked([{ conclusion: 'failure', run_started_at: t(0), updated_at: t(4) }, { conclusion: 'startup_failure' }])).toBe(true)
  })
  it('does not flag a real test failure or a pass', () => {
    expect(looksBillingLocked([{ conclusion: 'failure', run_started_at: t(0), updated_at: new Date(Date.UTC(2026, 11, 8, 10, 5)).toISOString() }])).toBe(false)
    expect(looksBillingLocked([{ conclusion: 'success' }])).toBe(false)
    expect(looksBillingLocked([])).toBe(false)
  })
})

describe('summariseAdvisors', () => {
  it('counts levels and lists errors before warnings, security first', () => {
    const s = summariseAdvisors(
      [{ title: 'RLS off', level: 'ERROR' }, { title: 'Search path', level: 'WARN' }],
      [{ title: 'Unused index', level: 'INFO' }, { title: 'Slow FK', level: 'WARN' }]
    )
    expect(s).toMatchObject({ errors: 1, warnings: 2, info: 1 })
    expect(s.top.map((x) => x.title)).toEqual(['RLS off', 'Search path', 'Slow FK'])
  })
})

describe('costs', () => {
  it('totals per currency and converts for the headline', () => {
    const t = costTotals(
      [
        { monthly_cost: 25, currency: 'USD' },
        { monthly_cost: 10, currency: 'GBP' },
        { monthly_cost: null, currency: 'GBP' },
      ],
      { GBP: 1, USD: 0.8, EUR: 0.9 }
    )
    expect(t).toEqual({ byCurrency: { USD: 25, GBP: 10 }, gbpMonthly: 30, gbpYearly: 360, priced: 2, unpriced: 1 })
  })
  it('reads FX overrides and ignores junk', () => {
    expect(fxRates({ BUILD_USD_TO_GBP: '0.75', BUILD_EUR_TO_GBP: 'x' })).toEqual({ GBP: 1, USD: 0.75, EUR: 0.86 })
  })
  it('validates the cost form', () => {
    expect(parseServiceForm({ name: '' })).toEqual({ error: 'Give the service a name.' })
    expect(parseServiceForm({ name: 'X', monthly_cost: '-1' })).toHaveProperty('error')
    expect(parseServiceForm({ name: 'X', billing_url: 'http://x' })).toHaveProperty('error')
    expect(parseServiceForm({ name: 'X', currency: 'JPY' })).toHaveProperty('error')
    expect(parseServiceForm({ name: ' Vercel ', monthly_cost: '£1,020.456', currency: 'usd', renews_on: '2027-01-01' })).toEqual({
      row: { name: 'Vercel', category: 'Other', plan: null, monthly_cost: 1020.46, currency: 'USD', billing_url: null, renews_on: '2027-01-01', notes: null },
    })
  })
})

describe('config and jobs', () => {
  it('reports set or missing without exposing values', () => {
    const list = envChecklist({ CRON_SECRET: 'abc', RESEND_API_KEY: '  ' })
    const flat = list.flatMap((g) => g.items)
    expect(flat.find((i) => i.name === 'CRON_SECRET')).toMatchObject({ set: true })
    expect(flat.find((i) => i.name === 'RESEND_API_KEY')).toMatchObject({ set: false })
    expect(JSON.stringify(list)).not.toContain('abc')
  })
  it('only allows jobs that exist in vercel.json', () => {
    expect(isKnownJob('gmail-sync', vercelConfig.crons)).toBe(true)
    expect(isKnownJob('nope', vercelConfig.crons)).toBe(false)
    expect(isKnownJob('../x', vercelConfig.crons)).toBe(false)
  })
  it('explains HTTP failures in a sentence', () => {
    expect(httpProblem('Vercel', 403, 'VERCEL_API_TOKEN')).toContain('permission')
    expect(httpProblem('Vercel', 500, 'VERCEL_API_TOKEN')).toBe('Vercel returned HTTP 500.')
  })
  it('a paused job is never late', () => {
    const s = evaluateCrons(
      [{ job: 'gmail-sync', schedule: '*/5 * * * *', intervalMinutes: 5 }],
      [{ job: 'gmail-sync', last_started_at: null, last_ok_at: '2026-01-01T00:00:00Z', last_error_at: null, last_error: null, paused_at: '2026-01-02T00:00:00Z' }],
      new Date('2026-12-12T00:00:00Z'),
      null
    )
    expect(s[0].state).toBe('paused')
  })
})
