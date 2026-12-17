// Client-safe open status wording (lib/email/tracking.ts is server-only: it
// uses crypto and Buffer).
import type { EmailLog, EmailOpenStatus } from '@/lib/types'

export type OpenSource = 'gmail' | 'apple' | 'outlook' | 'yahoo' | 'client'

export const OPEN_SOURCE_LABELS: Record<OpenSource, string> = {
  gmail: 'Gmail',
  apple: 'Apple Mail',
  outlook: 'Outlook',
  yahoo: 'Yahoo Mail',
  client: 'Mail app',
}

/** 'opened' once a counted open looks like a person; 'maybe' when every open so far looks like Apple's prefetch. */
export function openStatusOf(m: Pick<EmailLog, 'tracked' | 'open_count' | 'opens_maybe_automatic'>): EmailOpenStatus | null {
  if (!m.tracked) return null
  if (!m.open_count) return 'unopened'
  return m.opens_maybe_automatic ? 'maybe' : 'opened'
}

function short(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

export function openStatusLabel(m: Pick<EmailLog, 'direction' | 'tracked' | 'open_count' | 'opens_maybe_automatic' | 'last_opened_at'>):
  { status: EmailOpenStatus; label: string; hint: string; tone: 'green' | 'amber' | 'grey' } | null {
  if (m.direction !== 'outbound') return null
  const status = openStatusOf(m)
  if (!status) return null
  if (status === 'unopened') {
    return {
      status,
      label: 'Not opened yet',
      hint: 'No opens recorded. Some mail apps block images until the reader allows them, so it may have been read anyway.',
      tone: 'grey',
    }
  }
  const n = m.open_count ?? 0
  const times = n === 1 ? 'once' : `${n} times`
  const last = m.last_opened_at ? `, last ${short(m.last_opened_at)}` : ''
  if (status === 'maybe') {
    return {
      status,
      label: `Maybe opened${last}`,
      hint: 'Apple Mail loads images automatically when an email arrives, so this may not be a real open.',
      tone: 'amber',
    }
  }
  return { status, label: `Opened ${times}${last}`, hint: 'Counted when the recipient’s mail app loaded the email’s images.', tone: 'green' }
}

const PIXEL_TAG = /<img\b[^>]*\/api\/t\/o\/[A-Za-z0-9_-]+[^>]*>/gi

/** Remove any open-tracking pixel, so the sender viewing a copy in the OS never counts as an open. */
export function stripTrackingPixels(html: string): string {
  return html.replace(PIXEL_TAG, '')
}
