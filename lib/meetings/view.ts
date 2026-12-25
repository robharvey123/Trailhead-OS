// Client-safe meeting helpers (no Supabase imports).

// 'granola' is the stored source of meetings imported before that sync was
// removed (December 2026). Nothing writes it now; the rows stay readable.
export type MeetingSourceKind = 'granola' | 'trailhead_notes' | 'google_meet' | 'trailhead_call'

export const MEETING_SOURCE_LABELS: Record<MeetingSourceKind, string> = {
  granola: 'Imported notes',
  trailhead_notes: 'Trailhead Notes',
  google_meet: 'Google Meet',
  trailhead_call: 'Trailhead call',
}

export function fmtMeetingDate(iso: string | null, style: 'medium' | 'full' = 'medium'): string {
  if (!iso) return 'No date'
  return new Date(iso).toLocaleString('en-GB', { dateStyle: style, timeStyle: 'short', timeZone: 'Europe/London' })
}

export function fmtDuration(seconds: number | null): string | null {
  if (!seconds || seconds < 60) return null
  const m = Math.round(seconds / 60)
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`
}

type FilingShape = {
  filed_at: string | null
  openActions: number
  accounts: unknown[]
  engagement_id: string | null
  project_id: string | null
  product_slug: string | null
}

/** True when the meeting still needs someone to confirm where it belongs, or has actions to triage. */
export function meetingNeedsFiling(m: FilingShape): boolean {
  if (m.openActions > 0) return true
  if (m.filed_at) return false
  return !(m.accounts.length > 0 || m.engagement_id || m.project_id || m.product_slug)
}
