import { describe, expect, it } from 'vitest'
import { policyRisk, resolveRisk } from '@/lib/agents/risk-policy'
import { initialApprovalStatus, jsonBytes, permissionRank, rag, stripSecrets } from '@/lib/agents/rules'
import { addWeeks, currentWeekStart, isIsoDate, londonDate, londonMidnightUtc, mondayOf, weekStartOfInstant } from '@/lib/agents/week'
import { proposeActionInput, updateAgentInput } from '@/lib/agents/schemas'

describe('resolveRisk', () => {
  it('maps known action types', () => {
    expect(resolveRisk('create_task')).toBe('low')
    expect(resolveRisk('send_email')).toBe('outbound')
    expect(resolveRisk('raise_invoice')).toBe('money')
  })
  it('fails closed: unknown types are outbound', () => {
    expect(resolveRisk('something_unknown')).toBe('outbound')
    expect(policyRisk('constructor')).toBe('outbound')
    expect(policyRisk('__proto__')).toBe('outbound')
  })
  it('lets the caller raise risk, never lower it', () => {
    expect(resolveRisk('send_email', 'low')).toBe('outbound')
    expect(resolveRisk('raise_invoice', 'outbound')).toBe('money')
    expect(resolveRisk('create_task', 'money')).toBe('money')
    expect(resolveRisk('create_task', 'outbound')).toBe('outbound')
  })
})

describe('initialApprovalStatus', () => {
  it('auto approves only low risk on auto_low_risk agents', () => {
    expect(initialApprovalStatus('auto_low_risk', 'low')).toBe('auto_approved')
    expect(initialApprovalStatus('auto_low_risk', 'outbound')).toBe('pending')
    expect(initialApprovalStatus('auto_low_risk', 'money')).toBe('pending')
    expect(initialApprovalStatus('draft', 'low')).toBe('pending')
  })
  it('ranks permission levels', () => {
    expect(permissionRank('read_only')).toBeLessThan(permissionRank('draft'))
    expect(permissionRank('draft')).toBeLessThan(permissionRank('auto_low_risk'))
  })
})

describe('stripSecrets', () => {
  it('removes credential-looking keys at any depth', () => {
    expect(
      stripSecrets({ api_key: 'abc', to: 'a@b.com', nested: { Authorization: 'x', list: [{ refresh_token: 'y', ok: 1 }] }, password: 'p' })
    ).toEqual({ to: 'a@b.com', nested: { list: [{ ok: 1 }] } })
  })
  it('leaves scalars alone and measures bytes', () => {
    expect(stripSecrets('secret')).toBe('secret')
    expect(jsonBytes({ a: 'é' })).toBe(10)
  })
})

describe('rag', () => {
  it('is grey without a target or a value', () => {
    expect(rag(5, null, true)).toBe('grey')
    expect(rag(null, 5, true)).toBe('grey')
  })
  it('higher is better', () => {
    expect(rag(50, 50, true)).toBe('green')
    expect(rag(40, 50, true)).toBe('amber')
    expect(rag(39.9, 50, true)).toBe('red')
  })
  it('lower is better', () => {
    expect(rag(24, 24, false)).toBe('green')
    expect(rag(30, 24, false)).toBe('amber')
    expect(rag(30.1, 24, false)).toBe('red')
    expect(rag(0, 0, false)).toBe('green')
    expect(rag(1, 0, false)).toBe('red')
  })
})

describe('week helpers (Monday start, Europe/London)', () => {
  it('snaps any date to its Monday', () => {
    expect(mondayOf('2026-12-20')).toBe('2026-12-14') // Sunday
    expect(mondayOf('2026-12-21')).toBe('2026-12-21') // Monday
    expect(mondayOf('2026-12-23')).toBe('2026-12-21')
    expect(addWeeks('2026-12-21', -1)).toBe('2026-12-14')
    expect(addWeeks('2026-12-28', 1)).toBe('2027-01-04')
  })
  it('uses the London date across daylight saving', () => {
    // 23:30 UTC Sunday 29 Mar 2026 is 00:30 BST Monday 30 Mar: new week.
    expect(weekStartOfInstant('2026-03-29T23:30:00Z')).toBe('2026-03-30')
    // 23:30 UTC Sunday 1 Nov 2026 is 23:30 GMT Sunday: still the old week.
    expect(weekStartOfInstant('2026-11-01T23:30:00Z')).toBe('2026-10-26')
    expect(londonDate(new Date('2026-07-01T23:30:00Z'))).toBe('2026-07-02')
    expect(currentWeekStart(new Date('2026-12-20T12:00:00Z'))).toBe('2026-12-14')
  })
  it('finds London midnight in UTC', () => {
    expect(londonMidnightUtc('2026-07-02')).toBe('2026-07-01T23:00:00.000Z')
    expect(londonMidnightUtc('2026-12-01')).toBe('2026-12-01T00:00:00.000Z')
  })
  it('validates dates', () => {
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026-02-28')).toBe(true)
  })
})

describe('schemas', () => {
  it('reject unknown fields', () => {
    expect(updateAgentInput.safeParse({ approval_status: 'approved' }).success).toBe(false)
    expect(proposeActionInput.safeParse({ action_type: 'send_email', title: 't', payload: {}, decided_by: 'x' }).success).toBe(false)
    expect(proposeActionInput.safeParse({ action_type: 'send_email', title: 't', payload: {} }).success).toBe(true)
  })
})
