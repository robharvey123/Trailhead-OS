import Link from 'next/link'
import type { ReactNode } from 'react'
import Badge from '@/components/ui/Badge'
import { formatDateTime } from '@/lib/format'
import { getSyncState, type SyncStatusInput } from '@/lib/sync-status'

/**
 * The one "last synced" line in the OS.
 *
 * It reads the sync's real state (pass it down from the page, from the
 * database) and applies the single rule in `lib/sync-status.ts`:
 *
 *   ok               quiet caption: "Last synced 13 Nov 2026, 11:31"
 *   stale            amber badge: "Last synced 23 Sep 2026, 11:31. More than a day ago."
 *   needs_reconnect  red badge: "Google needs reconnecting", with a link to reconnect
 *   not_connected    whatever `notConnected` says (nothing by default)
 *
 * `action` is the "Sync now" (or "Reconnect") control. It always renders
 * beside the line, so a warning is never shown without its remedy.
 *
 * The root is a span and everything inside is phrasing content, so it can sit
 * in a `PageHeader` description. No hooks: usable from server and client
 * components alike.
 */
interface SyncStatusProps {
  status: SyncStatusInput
  /** What is connected, for the broken state: "Google needs reconnecting". */
  service?: string
  /** The words before the time. */
  label?: string
  /** The warning when there has never been a successful run. */
  neverLabel?: string
  /** Override the 24 hour threshold for a job that does not run daily. */
  staleAfterMs?: number
  /** The second sentence of the stale warning. Match it to `staleAfterMs`. */
  staleNote?: string
  /** Where "Reconnect" goes. Pass null when `action` already reconnects. */
  reconnectHref?: string | null
  /** Shown when nothing is connected. Default: render nothing. */
  notConnected?: ReactNode
  /** The control that fixes a warning: "Sync now", or "Reconnect". */
  action?: ReactNode
  className?: string
}

const CAPTION = 'text-xs text-[var(--text-3)]'

export default function SyncStatus({
  status,
  service,
  label = 'Last synced',
  neverLabel = 'Not synced yet',
  staleAfterMs,
  staleNote = 'More than a day ago.',
  reconnectHref = '/calendar/integrations',
  notConnected,
  action,
  className,
}: SyncStatusProps) {
  const state = getSyncState(status, { staleAfterMs })
  const wrapper = `inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 ${className ?? ''}`
  const last = status.lastSuccessAt ? `${label} ${formatDateTime(status.lastSuccessAt)}` : null

  if (state === 'not_connected') {
    if (!notConnected && !action) return null
    return (
      <span className={wrapper}>
        {notConnected ? <span className={CAPTION}>{notConnected}</span> : null}
        {action}
      </span>
    )
  }

  if (state === 'ok') {
    return (
      <span className={wrapper}>
        <span className={CAPTION}>{last}</span>
        {action}
      </span>
    )
  }

  if (state === 'stale') {
    return (
      <span className={wrapper}>
        <Badge tone="amber">{last ? `${last}. ${staleNote}` : `${neverLabel}.`}</Badge>
        {action}
      </span>
    )
  }

  // needs_reconnect. Either the grant was rejected and the account has to be
  // reconnected, or the last run failed with an error worth showing.
  const error = status.error?.trim()
  return (
    <span className={wrapper}>
      {status.needsReconnect ? (
        <>
          <Badge tone="red">{service ? `${service} needs reconnecting` : 'Needs reconnecting'}</Badge>
          {reconnectHref ? (
            <Link
              href={reconnectHref}
              className="text-xs font-semibold text-[var(--accent-strong)] underline underline-offset-2"
            >
              Reconnect
            </Link>
          ) : null}
        </>
      ) : (
        <>
          <Badge tone="red">Last sync failed</Badge>
          {error ? (
            <span className="text-xs text-[var(--red-strong)]" title={error}>
              {error.length > 160 ? `${error.slice(0, 160)}...` : error}
            </span>
          ) : null}
        </>
      )}
      {last ? <span className={CAPTION}>{last}</span> : null}
      {action}
    </span>
  )
}
