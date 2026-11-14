'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'

/**
 * Per-user sidebar preferences: pinned destinations and collapsed groups.
 *
 * They live in localStorage under keys that carry the user id, so two people
 * sharing a browser keep their own. They are read through
 * useSyncExternalStore: the server and the hydration render both see "nothing
 * stored" and draw the defaults, and the stored values arrive straight after,
 * so the markup always matches.
 *
 * Every storage call is wrapped, because Safari private windows and locked-down
 * browsers throw on access. When a write fails the value is held in memory, so
 * pinning still works for the rest of the visit.
 */

const listeners = new Set<() => void>()
const memory = new Map<string, string>()

function subscribe(callback: () => void) {
  listeners.add(callback)
  window.addEventListener('storage', callback) // keeps other tabs in step
  return () => {
    listeners.delete(callback)
    window.removeEventListener('storage', callback)
  }
}

function read(key: string): string | null {
  try {
    const stored = window.localStorage.getItem(key)
    if (stored !== null) return stored
  } catch {
    // Storage is blocked. Fall through to the in-memory copy.
  }
  return memory.get(key) ?? null
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
    memory.delete(key)
  } catch {
    memory.set(key, value)
  }
  listeners.forEach((callback) => callback())
}

function parse(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function toPins(raw: string | null): string[] {
  const value = parse(raw)
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((entry): entry is string => typeof entry === 'string'))]
}

function toCollapsed(raw: string | null): Record<string, boolean> {
  const value = parse(raw)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const result: Record<string, boolean> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'boolean') result[key] = entry
  }
  return result
}

const serverSnapshot = () => null

export interface NavPrefs {
  /** Pinned destinations (nav hrefs), in the order they were pinned. */
  pins: string[]
  /** Group id to collapsed. A group with no entry uses its default. */
  collapsedGroups: Record<string, boolean>
  togglePin: (href: string) => void
  setGroupCollapsed: (groupId: string, collapsed: boolean) => void
}

export function useNavPrefs(userId: string | undefined): NavPrefs {
  const scope = userId || 'anon'
  const pinsKey = `os:nav:${scope}:pins`
  const groupsKey = `os:nav:${scope}:collapsed-groups`

  // The snapshots are the raw strings: a string compares by value, so the store
  // never reports a change that did not happen.
  const pinsRaw = useSyncExternalStore(subscribe, () => read(pinsKey), serverSnapshot)
  const groupsRaw = useSyncExternalStore(subscribe, () => read(groupsKey), serverSnapshot)

  const pins = useMemo(() => toPins(pinsRaw), [pinsRaw])
  const collapsedGroups = useMemo(() => toCollapsed(groupsRaw), [groupsRaw])

  const togglePin = useCallback(
    (href: string) => {
      const current = toPins(read(pinsKey))
      const next = current.includes(href) ? current.filter((pin) => pin !== href) : [...current, href]
      write(pinsKey, JSON.stringify(next))
    },
    [pinsKey]
  )

  const setGroupCollapsed = useCallback(
    (groupId: string, collapsed: boolean) => {
      write(groupsKey, JSON.stringify({ ...toCollapsed(read(groupsKey)), [groupId]: collapsed }))
    },
    [groupsKey]
  )

  return { pins, collapsedGroups, togglePin, setGroupCollapsed }
}
