'use client'

import { useCalls } from './CallProvider'
import type { NewCallInput } from '@/lib/calls/rooms'

/** Starts a video call inside Trailhead (or rejoins the room for this event). */
export default function StartCallButton({
  input = {},
  roomId,
  label = 'Video call',
  className = 'btn btn-ghost',
}: {
  input?: NewCallInput
  /** Join this existing room instead of making one. */
  roomId?: string | null
  label?: string
  className?: string
}) {
  const { start, join, busy, active } = useCalls()
  const inThisCall = !!active && !!roomId && active.id === roomId
  return (
    <button
      type="button"
      className={className}
      disabled={busy || inThisCall}
      onClick={() => (roomId ? join(roomId) : start(input))}
    >
      {busy ? 'Starting…' : inThisCall ? 'In call' : label}
    </button>
  )
}
