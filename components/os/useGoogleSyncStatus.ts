'use client'

import { useCallback, useEffect, useState } from 'react'
import type { GoogleSyncStatus } from '@/lib/sync-status'

async function fetchGoogleSyncStatus(): Promise<GoogleSyncStatus | null> {
  try {
    const response = await fetch('/api/sync/status', { cache: 'no-store' })
    if (!response.ok) return null
    return (await response.json()) as GoogleSyncStatus
  } catch {
    return null
  }
}

/**
 * The Google syncs' real state, for a client component whose page does not
 * hand it down. `status` is null until the first answer arrives, and stays
 * null if the request fails, so a caller shows no sync line rather than a
 * guessed one. Call `reload` after a manual sync to re-read it.
 */
export function useGoogleSyncStatus(): { status: GoogleSyncStatus | null; reload: () => Promise<void> } {
  const [status, setStatus] = useState<GoogleSyncStatus | null>(null)

  const reload = useCallback(async () => {
    const next = await fetchGoogleSyncStatus()
    if (next) setStatus(next)
  }, [])

  useEffect(() => {
    let cancelled = false
    void fetchGoogleSyncStatus().then((next) => {
      if (!cancelled && next) setStatus(next)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return { status, reload }
}
