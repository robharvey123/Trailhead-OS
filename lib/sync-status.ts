/**
 * The one rule for "is this sync healthy?".
 *
 * Every sync line in the OS (calendar, mail, Granola, calendar feeds, Search
 * Console, ad accounts, the site crawl) reads its state from here and renders
 * it through `components/os/SyncStatus.tsx`, so a stale or broken sync can
 * never look like a healthy one.
 *
 * Pure: no database, no clock unless you let `now` default.
 */

export type SyncState =
  /** Nothing is connected, so there is nothing to be stale. */
  | 'not_connected'
  /** The connection is broken: the last run failed, or the grant was revoked. */
  | 'needs_reconnect'
  /** Connected, but the last success is too old, or there has never been one. */
  | 'stale'
  | 'ok'

export interface SyncStatusInput {
  /** When the sync last finished without an auth or API failure. */
  lastSuccessAt: string | Date | null | undefined
  /** The stored grant was rejected (Google's `invalid_grant`). */
  needsReconnect?: boolean | null
  /** The error from the most recent run, when that run failed. */
  error?: string | null
  /** False when no account or source is connected. Defaults to true. */
  connected?: boolean
}

/** A sync that last succeeded more than this many hours ago is stale. */
export const SYNC_STALE_AFTER_HOURS = 24
export const SYNC_STALE_AFTER_MS = SYNC_STALE_AFTER_HOURS * 60 * 60 * 1000

/**
 * For the one job that does not run daily: the site crawl starts when the last
 * one is 30 days old and is collected on a later tick, so it gets a day's grace.
 */
export const MONTHLY_SYNC_STALE_AFTER_MS = 31 * 24 * 60 * 60 * 1000

function toTime(value: SyncStatusInput['lastSuccessAt']): number | null {
  if (!value) return null
  const time = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isNaN(time) ? null : time
}

/**
 * Order of precedence: not connected, then broken, then stale, then ok.
 * A broken connection outranks a recent success because the next run will fail.
 */
export function getSyncState(
  input: SyncStatusInput,
  options: { now?: Date; staleAfterMs?: number } = {}
): SyncState {
  if (input.connected === false) return 'not_connected'
  if (input.needsReconnect || input.error?.trim()) return 'needs_reconnect'

  const last = toTime(input.lastSuccessAt)
  if (last === null) return 'stale'

  const now = (options.now ?? new Date()).getTime()
  const staleAfterMs = options.staleAfterMs ?? SYNC_STALE_AFTER_MS
  return now - last > staleAfterMs ? 'stale' : 'ok'
}

/**
 * Fold several accounts into one status for a single line, taking the worst
 * of each field: any account that needs reconnecting marks the whole line, and
 * the line's last success is the oldest one (never, if any account has never
 * succeeded). No accounts means not connected.
 */
export function combineSyncStatus(inputs: SyncStatusInput[]): SyncStatusInput {
  const connected = inputs.filter((input) => input.connected !== false)
  if (connected.length === 0) return { connected: false, lastSuccessAt: null }

  let oldest: number | null = null
  let neverSucceeded = false
  for (const input of connected) {
    const time = toTime(input.lastSuccessAt)
    if (time === null) neverSucceeded = true
    else if (oldest === null || time < oldest) oldest = time
  }

  return {
    connected: true,
    needsReconnect: connected.some((input) => Boolean(input.needsReconnect)),
    error: connected.find((input) => input.error?.trim())?.error ?? null,
    lastSuccessAt: neverSucceeded || oldest === null ? null : new Date(oldest).toISOString(),
  }
}

/** The columns of a `google_tokens` row that describe its sync health. */
export interface GoogleSyncTokenFields {
  needs_reconnect?: boolean | null
  auth_error?: string | null
  last_calendar_sync_at?: string | null
  last_gmail_sync_at?: string | null
  created_at?: string | null
}

/** Both Google syncs' states: what `/api/sync/status` returns. */
export interface GoogleSyncStatus {
  calendar: SyncStatusInput
  mail: SyncStatusInput
}

/**
 * Calendar sync runs for every connected Google account, so its status is the
 * worst across them.
 *
 * `auth_error` is deliberately not passed as `error`: it is only ever set
 * together with `needs_reconnect`, and its value (`invalid_grant`) is not copy.
 */
export function googleCalendarSyncStatus(tokens: GoogleSyncTokenFields[]): SyncStatusInput {
  return combineSyncStatus(
    tokens.map((token) => ({
      connected: true,
      needsReconnect: Boolean(token.needs_reconnect),
      lastSuccessAt: token.last_calendar_sync_at ?? null,
    }))
  )
}

/**
 * Mail is read with one account only: the most recently connected one
 * (`getAuthenticatedClient()` with no id). Its status is that account's.
 */
export function googleMailSyncStatus(tokens: GoogleSyncTokenFields[]): SyncStatusInput {
  if (tokens.length === 0) return { connected: false, lastSuccessAt: null }
  const newest = [...tokens].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))[
    tokens.length - 1
  ]
  return {
    connected: true,
    needsReconnect: Boolean(newest.needs_reconnect),
    lastSuccessAt: newest.last_gmail_sync_at ?? null,
  }
}
