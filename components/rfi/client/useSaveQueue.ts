'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { RfiResponseState } from '@/lib/rfi/types'

/**
 * Autosave with a local queue for flaky signal.
 *
 * Each item's latest answer is the only thing queued (last write wins, so a
 * burst of typing is one save). The queue is mirrored to localStorage, so a
 * save that failed offline survives a closed tab and is retried on the next
 * visit. Retries back off from 3 to 30 seconds and fire at once when the
 * browser says it is back online.
 */

export interface PendingSave {
  item_id: string
  state: RfiResponseState
  value: unknown
  help_note?: string | null
}

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'retrying' | 'error'

export interface SaveFailure {
  item_id: string
  message: string
}

interface Options {
  token: string
  onInactive: () => void
  onSaved?: (itemId: string, state: RfiResponseState) => void
  onRejected?: (failure: SaveFailure) => void
}

function storageKey(token: string) {
  return `rfi-queue:${token.slice(0, 12)}`
}

function readStored(token: string): Record<string, PendingSave> {
  try {
    const raw = window.localStorage.getItem(storageKey(token))
    return raw ? (JSON.parse(raw) as Record<string, PendingSave>) : {}
  } catch {
    return {}
  }
}

function writeStored(token: string, queue: Record<string, PendingSave>) {
  try {
    if (Object.keys(queue).length === 0) window.localStorage.removeItem(storageKey(token))
    else window.localStorage.setItem(storageKey(token), JSON.stringify(queue))
  } catch {
    /* private mode or full storage: the in-memory queue still works */
  }
}

export function useSaveQueue({ token, onInactive, onSaved, onRejected }: Options) {
  const queue = useRef<Record<string, PendingSave>>({})
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const flushing = useRef(false)
  const retryDelay = useRef(3000)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null)
  const callbacks = useRef({ onInactive, onSaved, onRejected })
  useEffect(() => {
    callbacks.current = { onInactive, onSaved, onRejected }
  }, [onInactive, onSaved, onRejected])
  // flush schedules itself again; going through a ref keeps the hook rules happy.
  const flushRef = useRef<() => Promise<void>>(async () => {})

  const flush = useCallback(async () => {
    if (flushing.current) return
    const pending = Object.values(queue.current)
    if (pending.length === 0) return
    flushing.current = true
    setStatus('saving')
    let failedNetwork = false
    for (const save of pending) {
      try {
        const res = await fetch(`/api/rfi-link/${token}/answer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(save),
        })
        // A newer edit may have replaced this one while it was in flight.
        const stillCurrent = queue.current[save.item_id] === save
        if (res.status === 410) {
          flushing.current = false
          callbacks.current.onInactive()
          return
        }
        if (res.ok) {
          const body = (await res.json().catch(() => ({}))) as { state?: RfiResponseState }
          if (stillCurrent) delete queue.current[save.item_id]
          callbacks.current.onSaved?.(save.item_id, body.state ?? save.state)
          continue
        }
        if (res.status === 429 || res.status >= 500) {
          failedNetwork = true
          continue
        }
        // 4xx: the answer itself was refused (password, bad shape). Do not retry it.
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        if (stillCurrent) delete queue.current[save.item_id]
        callbacks.current.onRejected?.({ item_id: save.item_id, message: body.error ?? 'That answer did not save.' })
      } catch {
        failedNetwork = true
      }
    }
    writeStored(token, queue.current)
    flushing.current = false

    if (failedNetwork) {
      setStatus('retrying')
      if (retryTimer.current) clearTimeout(retryTimer.current)
      retryTimer.current = setTimeout(() => void flushRef.current(), retryDelay.current)
      retryDelay.current = Math.min(retryDelay.current * 2, 30000)
    } else if (Object.keys(queue.current).length > 0) {
      void flushRef.current()
    } else {
      retryDelay.current = 3000
      setStatus('saved')
      setLastSavedAt(Date.now())
    }
  }, [token])

  useEffect(() => {
    flushRef.current = flush
  }, [flush])

  /** Queue a save. delayMs 0 saves now (blur, taps); typing uses about a second. */
  const enqueue = useCallback(
    (save: PendingSave, delayMs = 0) => {
      queue.current[save.item_id] = save
      writeStored(token, queue.current)
      if (timers.current[save.item_id]) clearTimeout(timers.current[save.item_id])
      if (delayMs > 0) {
        timers.current[save.item_id] = setTimeout(() => void flush(), delayMs)
      } else {
        void flush()
      }
    },
    [flush, token]
  )

  /** Save anything still waiting on a typing timer, now. */
  const flushNow = useCallback(() => {
    for (const t of Object.values(timers.current)) clearTimeout(t)
    timers.current = {}
    return flush()
  }, [flush])

  useEffect(() => {
    const stored = readStored(token)
    if (Object.keys(stored).length > 0) {
      queue.current = { ...stored, ...queue.current }
      // Deferred a tick so the first flush is not a synchronous setState in this effect.
      const resume = setTimeout(() => void flushRef.current(), 0)
      retryTimer.current = resume
    }
    const online = () => {
      retryDelay.current = 3000
      void flush()
    }
    window.addEventListener('online', online)
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (Object.keys(queue.current).length > 0) {
        void flush()
        e.preventDefault()
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('beforeunload', beforeUnload)
      if (retryTimer.current) clearTimeout(retryTimer.current)
    }
  }, [flush, token])

  const pendingValues = useCallback(() => ({ ...queue.current }), [])

  return { enqueue, flushNow, status, lastSavedAt, pendingValues }
}
