'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'

/**
 * Keeps /growth/fixes current without a manual refresh: any change to
 * seo_fixes (a PR opening, a merge, a close, a build starting) re-renders the
 * page through Supabase Realtime, and coming back to the tab re-checks too, in
 * case an event was missed while the laptop slept.
 *
 * seo_fixes is RLS-locked to is_admin(), and Realtime checks RLS against the
 * socket's JWT, so the socket is given the user's token before subscribing.
 */
export function LiveFixes() {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [live, setLive] = useState<'connecting' | 'live' | 'offline'>('connecting')

  useEffect(() => {
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => router.refresh(), 500)
    }

    void (async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (cancelled) return
      if (session?.access_token) supabase.realtime.setAuth(session.access_token)
      channel = supabase
        .channel('growth:seo_fixes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'seo_fixes' }, refresh)
        .subscribe((status) => {
          setLive(status === 'SUBSCRIBED' ? 'live' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED' ? 'offline' : 'connecting')
        })
    })()

    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      if (timer.current) clearTimeout(timer.current)
      if (channel) void supabase.removeChannel(channel)
    }
  }, [router, supabase])

  return (
    <p className="text-xs text-[color:var(--text-3)]" aria-live="polite">
      <span
        className={`mr-1.5 inline-block h-2 w-2 rounded-full ${live === 'live' ? 'bg-[var(--emerald-strong)]' : live === 'offline' ? 'bg-[var(--red-strong)]' : 'bg-[color:var(--text-3)]'}`}
      />
      {live === 'live' ? 'Live: merges and new PRs show here by themselves.' : live === 'offline' ? 'Live updates paused. They resume when you come back to this tab.' : 'Connecting live updates…'}
    </p>
  )
}
