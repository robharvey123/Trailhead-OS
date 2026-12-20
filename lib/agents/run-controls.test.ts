import { describe, expect, it } from 'vitest'
import { queueDisabledReason, queuedBadge, splitRunRequests } from '@/lib/agents/run-controls'
import { pauseAllInput, runRequestInput, startRunInput } from '@/lib/agents/schemas'

const ctx = { ready: true, allPaused: false, approverIds: new Set(['a1']) }

describe('queueDisabledReason', () => {
  it('allows an approver on an active agent', () => {
    expect(queueDisabledReason({ id: 'a1', status: 'active' }, ctx)).toBeNull()
  })
  it('blocks non-approvers first', () => {
    expect(queueDisabledReason({ id: 'a2', status: 'active' }, ctx)).toMatch(/approvers/)
  })
  it('blocks while all agents are paused', () => {
    expect(queueDisabledReason({ id: 'a1', status: 'active' }, { ...ctx, allPaused: true })).toBe('All agents are paused')
  })
  it('blocks paused and retired agents', () => {
    expect(queueDisabledReason({ id: 'a1', status: 'paused' }, ctx)).toBe('This agent is paused')
    expect(queueDisabledReason({ id: 'a1', status: 'retired' }, ctx)).toBe('This agent is retired')
  })
})

describe('queuedBadge', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  it('is fresh under two hours', () => {
    expect(queuedBadge('2026-12-20T11:30:00Z', now)).toEqual({ label: 'Queued 30 min ago', stale: false })
  })
  it('turns stale after two hours', () => {
    expect(queuedBadge('2026-12-20T09:00:00Z', now).stale).toBe(true)
  })
})

describe('splitRunRequests', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  it('finds the live queued request and flags expired ones', () => {
    const rows = [
      { id: 'old', status: 'queued', expires_at: '2026-12-20T11:00:00Z' },
      { id: 'done', status: 'completed', expires_at: '2026-12-21T11:00:00Z' },
    ]
    const { live, expired } = splitRunRequests(rows, now)
    expect(live).toBeNull()
    expect(expired.has('old')).toBe(true)
  })
})

describe('run control schemas', () => {
  it('bounds note and reason at 500 and rejects unknown fields', () => {
    expect(runRequestInput.safeParse({ note: 'x'.repeat(500) }).success).toBe(true)
    expect(runRequestInput.safeParse({ note: 'x'.repeat(501) }).success).toBe(false)
    expect(pauseAllInput.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false)
    expect(pauseAllInput.safeParse({ all_paused: false }).success).toBe(false)
  })
  it('accepts request_id on run start', () => {
    expect(startRunInput.safeParse({ request_id: '6f1c1f9e-4c1a-4a51-9a63-2f3a8c0b1d2e' }).success).toBe(true)
    expect(startRunInput.safeParse({ request_id: 'nope' }).success).toBe(false)
  })
})
