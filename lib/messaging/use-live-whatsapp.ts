'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

export type LiveStatus = 'connecting' | 'live' | 'offline'

/** The columns a change event carries that callers filter on. */
export type WhatsAppChange = {
  conversation_id: string | null
  contact_id: string | null
  account_id: string | null
  direction: string | null
}

type Options = {
  /** Only listen to one chat (server-side filter). Omit to hear every chat the user can see. */
  conversationId?: string
  /** Off while a panel is collapsed, so hidden chats don't poll. */
  enabled?: boolean
  /** Fallback poll while the realtime socket isn't live (SQL not run, network drop). */
  pollMs?: number
  /** Slow safety poll while live, in case an event is missed. 0 turns it off. */
  livePollMs?: number
}

/**
 * Live WhatsApp updates. Streams whatsapp_messages inserts and updates through
 * Supabase Realtime and calls onChange, coalescing bursts (a sync writes many
 * rows). The messages are RLS-locked (owner_only), and Realtime checks RLS
 * against the socket's JWT, so the socket is authenticated with the user's
 * access token before subscribing; otherwise events are dropped silently while
 * the channel still reports SUBSCRIBED. When the socket isn't live it falls
 * back to polling, and it always catches up when the tab regains focus.
 */
export function useLiveWhatsApp(
  onChange: (change: WhatsAppChange | null) => void,
  { conversationId, enabled = true, pollMs = 15_000, livePollMs = 60_000 }: Options = {},
): LiveStatus {
  const supabase = useMemo(() => createClient(), [])
  const [status, setStatus] = useState<LiveStatus>('connecting')
  const cb = useRef(onChange)
  useEffect(() => { cb.current = onChange })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Realtime subscription.
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null
    const fire = (change: WhatsAppChange | null) => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => cb.current(change), 400)
    }

    void (async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (cancelled) return
      if (session?.access_token) supabase.realtime.setAuth(session.access_token)
      const filter = conversationId ? `conversation_id=eq.${conversationId}` : undefined
      const handler = (payload: { new: Record<string, unknown> | null; old: Record<string, unknown> | null }) => {
        const row = (payload.new && Object.keys(payload.new).length ? payload.new : payload.old) ?? {}
        fire({
          conversation_id: (row.conversation_id as string | null) ?? null,
          contact_id: (row.contact_id as string | null) ?? null,
          account_id: (row.account_id as string | null) ?? null,
          direction: (row.direction as string | null) ?? null,
        })
      }
      channel = supabase
        .channel(`whatsapp:${conversationId ?? 'all'}:${Math.random().toString(36).slice(2, 8)}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'whatsapp_messages', filter }, handler)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'whatsapp_messages', filter }, handler)
        .subscribe((s) => {
          if (cancelled) return
          setStatus(s === 'SUBSCRIBED' ? 'live' : s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED' ? 'offline' : 'connecting')
        })
    })()

    return () => {
      cancelled = true
      if (timer.current) clearTimeout(timer.current)
      if (channel) void supabase.removeChannel(channel)
    }
  }, [enabled, conversationId, supabase])

  // Poll as a fallback, and catch up on focus.
  useEffect(() => {
    if (!enabled) return
    const every = status === 'live' ? livePollMs : pollMs
    const tick = () => { if (document.visibilityState === 'visible') cb.current(null) }
    const id = every > 0 ? setInterval(tick, every) : null
    const onVisible = () => { if (document.visibilityState === 'visible') cb.current(null) }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      if (id) clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [enabled, status, pollMs, livePollMs])

  return status
}
