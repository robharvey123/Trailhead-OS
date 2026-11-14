import { describe, expect, it } from 'vitest'
import {
  MONTHLY_SYNC_STALE_AFTER_MS,
  SYNC_STALE_AFTER_HOURS,
  SYNC_STALE_AFTER_MS,
  combineSyncStatus,
  getSyncState,
  googleCalendarSyncStatus,
  googleMailSyncStatus,
} from './sync-status'

const NOW = new Date('2026-11-14T09:00:00Z')
const at = (input: Parameters<typeof getSyncState>[0]) => getSyncState(input, { now: NOW })

describe('getSyncState', () => {
  it('uses a 24 hour threshold', () => {
    expect(SYNC_STALE_AFTER_HOURS).toBe(24)
    expect(SYNC_STALE_AFTER_MS).toBe(24 * 60 * 60 * 1000)
  })

  it('is ok when the last success is inside the threshold', () => {
    expect(at({ lastSuccessAt: '2026-11-14T08:30:00Z' })).toBe('ok')
    expect(at({ lastSuccessAt: new Date('2026-11-13T09:00:01Z') })).toBe('ok')
  })

  it('is ok at exactly 24 hours and stale just past it', () => {
    expect(at({ lastSuccessAt: '2026-11-13T09:00:00Z' })).toBe('ok')
    expect(at({ lastSuccessAt: '2026-11-13T08:59:59Z' })).toBe('stale')
  })

  it('is stale when the last success is weeks old', () => {
    expect(at({ lastSuccessAt: '2026-09-23T10:31:56Z' })).toBe('stale')
  })

  it('is stale when connected and never synced', () => {
    expect(at({ lastSuccessAt: null })).toBe('stale')
    expect(at({ lastSuccessAt: undefined, connected: true })).toBe('stale')
    expect(at({ lastSuccessAt: 'not a date' })).toBe('stale')
  })

  it('is not_connected whatever else is set', () => {
    expect(at({ lastSuccessAt: null, connected: false })).toBe('not_connected')
    expect(at({ lastSuccessAt: '2026-11-14T08:30:00Z', connected: false, needsReconnect: true })).toBe(
      'not_connected'
    )
  })

  it('is needs_reconnect when the grant is rejected, even after a recent success', () => {
    expect(at({ lastSuccessAt: '2026-11-14T08:30:00Z', needsReconnect: true })).toBe('needs_reconnect')
    expect(at({ lastSuccessAt: null, needsReconnect: true })).toBe('needs_reconnect')
  })

  it('is needs_reconnect when the last run left an error', () => {
    expect(at({ lastSuccessAt: '2026-11-14T08:30:00Z', error: 'HTTP 404' })).toBe('needs_reconnect')
  })

  it('ignores an empty error and a false or null flag', () => {
    expect(at({ lastSuccessAt: '2026-11-14T08:30:00Z', error: '  ', needsReconnect: false })).toBe('ok')
    expect(at({ lastSuccessAt: '2026-11-14T08:30:00Z', error: null, needsReconnect: null })).toBe('ok')
  })

  it('takes a longer threshold for a job that does not run daily', () => {
    const monthly = { now: NOW, staleAfterMs: MONTHLY_SYNC_STALE_AFTER_MS }
    expect(getSyncState({ lastSuccessAt: '2026-10-20T09:00:00Z' }, monthly)).toBe('ok')
    expect(getSyncState({ lastSuccessAt: '2026-10-01T09:00:00Z' }, monthly)).toBe('stale')
    expect(getSyncState({ lastSuccessAt: null }, monthly)).toBe('stale')
  })

  it('never goes stale by age for an on-demand pull, only when it has never run', () => {
    const onDemand = { now: NOW, staleAfterMs: Number.POSITIVE_INFINITY }
    expect(getSyncState({ lastSuccessAt: '2025-01-01T00:00:00Z' }, onDemand)).toBe('ok')
    expect(getSyncState({ lastSuccessAt: null }, onDemand)).toBe('stale')
  })
})

describe('combineSyncStatus', () => {
  it('is not connected with no accounts', () => {
    expect(combineSyncStatus([])).toEqual({ connected: false, lastSuccessAt: null })
    expect(at(combineSyncStatus([]))).toBe('not_connected')
  })

  it('takes the oldest success', () => {
    const combined = combineSyncStatus([
      { lastSuccessAt: '2026-11-14T08:30:00Z' },
      { lastSuccessAt: '2026-11-10T08:30:00Z' },
    ])
    expect(combined.lastSuccessAt).toBe('2026-11-10T08:30:00.000Z')
    expect(at(combined)).toBe('stale')
  })

  it('has never succeeded if any account has not', () => {
    const combined = combineSyncStatus([{ lastSuccessAt: '2026-11-14T08:30:00Z' }, { lastSuccessAt: null }])
    expect(combined.lastSuccessAt).toBeNull()
  })

  it('needs reconnecting if any account does', () => {
    const combined = combineSyncStatus([
      { lastSuccessAt: '2026-11-14T08:30:00Z' },
      { lastSuccessAt: '2026-11-14T08:30:00Z', needsReconnect: true },
    ])
    expect(at(combined)).toBe('needs_reconnect')
  })
})

describe('google token rows', () => {
  const healthy = {
    created_at: '2026-01-01T00:00:00Z',
    needs_reconnect: false,
    last_calendar_sync_at: '2026-11-14T08:30:00Z',
    last_gmail_sync_at: '2026-11-14T08:55:00Z',
  }
  const dead = {
    created_at: '2026-06-01T00:00:00Z',
    needs_reconnect: true,
    auth_error: 'invalid_grant',
    last_calendar_sync_at: '2026-09-24T07:00:00Z',
    last_gmail_sync_at: '2026-09-29T07:00:00Z',
  }

  it('reports no account as not connected', () => {
    expect(at(googleCalendarSyncStatus([]))).toBe('not_connected')
    expect(at(googleMailSyncStatus([]))).toBe('not_connected')
  })

  it('reads a healthy account as ok', () => {
    expect(at(googleCalendarSyncStatus([healthy]))).toBe('ok')
    expect(at(googleMailSyncStatus([healthy]))).toBe('ok')
  })

  it('reads the production state, a rejected grant, as needs_reconnect', () => {
    expect(at(googleCalendarSyncStatus([dead]))).toBe('needs_reconnect')
    expect(at(googleMailSyncStatus([dead]))).toBe('needs_reconnect')
  })

  it('reads a row from before the migration as stale, not ok', () => {
    expect(at(googleCalendarSyncStatus([{ needs_reconnect: false }]))).toBe('stale')
  })

  it('judges calendar by every account and mail by the newest only', () => {
    expect(at(googleCalendarSyncStatus([healthy, dead]))).toBe('needs_reconnect')
    expect(at(googleMailSyncStatus([dead, healthy]))).toBe('needs_reconnect')
    const older = { ...dead, created_at: '2025-01-01T00:00:00Z' }
    expect(at(googleMailSyncStatus([healthy, older]))).toBe('ok')
  })
})
