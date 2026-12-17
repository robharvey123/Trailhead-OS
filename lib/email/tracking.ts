// Email open tracking. Each tracked outbound email carries a 1x1 image whose
// URL holds a random token; when the recipient's mail client loads images, the
// pixel route records an open against the email_logs row with that token.
//
// What an "open" can and cannot tell you:
// - One pixel per message, so with several recipients an open means "someone
//   opened it", not which person.
// - Gmail loads images through its own proxy when the reader opens the mail,
//   so Gmail opens are real.
// - Apple Mail Privacy Protection fetches every image when the mail is
//   delivered, opened or not. Those hits are kept but labelled as possibly
//   automatic so they never read as a confirmed open.
// - Outlook and some corporate clients block images until the reader allows
//   them, so an unopened email may simply have had images off.
// - The sender's own views must not count: the copy stored in the OS never
//   holds the pixel, hits in the first seconds after sending (Gmail's own sent
//   copy, delivery scanners) are ignored, and so are hits from the IP address
//   the email was sent from.

import { randomBytes } from 'crypto'
import { appOrigin } from '@/lib/site'
import type { OpenSource } from '@/lib/email/open-status'

/** Path prefix of the pixel route. Kept short and neutral: recipients can see it. */
export const PIXEL_PATH = '/api/t/o'

/** Hits this soon after sending are scanners or the sender's own sent copy. */
export const SEND_GRACE_MS = 20_000

/** Apple's privacy proxy prefetches on delivery, usually within this window. */
const APPLE_PREFETCH_MS = 5 * 60_000

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22,64}$/

/** A fresh unguessable token (128 bits, base64url). */
export function newTrackingToken(): string {
  return randomBytes(16).toString('base64url')
}

export function isTrackingToken(value: string): boolean {
  return TOKEN_PATTERN.test(value)
}

export function trackingPixelUrl(token: string, origin = appOrigin()): string {
  return `${origin}${PIXEL_PATH}/${token}`
}

/** The invisible image appended to the HTML part of a tracked email. */
export function trackingPixelHtml(token: string, origin = appOrigin()): string {
  return `<img src="${trackingPixelUrl(token, origin)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0" />`
}

/** Put the pixel just before </body>, or at the end when there is no body tag. */
export function addTrackingPixel(html: string, token: string, origin = appOrigin()): string {
  const pixel = trackingPixelHtml(token, origin)
  const i = html.toLowerCase().lastIndexOf('</body>')
  return i === -1 ? html + pixel : html.slice(0, i) + pixel + html.slice(i)
}

export { stripTrackingPixels } from '@/lib/email/open-status'

export { OPEN_SOURCE_LABELS, type OpenSource } from '@/lib/email/open-status'

/** Which mail system fetched the pixel, from its User-Agent. */
export function classifyOpen(userAgent: string | null | undefined): OpenSource {
  const ua = (userAgent ?? '').trim()
  if (/GoogleImageProxy|ggpht\.com/i.test(ua)) return 'gmail'
  if (/YahooMailProxy/i.test(ua)) return 'yahoo'
  if (/Outlook|Microsoft Office|ms-office|MSOffice/i.test(ua)) return 'outlook'
  // Apple Mail Privacy Protection fetches with a bare "Mozilla/5.0".
  if (ua === 'Mozilla/5.0' || ua === '') return 'apple'
  return 'client'
}

export type OpenDecision = { counted: boolean; reason: 'counted' | 'grace' | 'sender' ; maybeAutomatic: boolean }

/** Should this pixel hit count as an open? */
export function decideOpen(input: {
  sentAt: string | null | undefined
  openedAt: Date
  ip: string | null
  senderIp: string | null | undefined
  source: OpenSource
}): OpenDecision {
  const sent = input.sentAt ? Date.parse(input.sentAt) : NaN
  const sinceSend = Number.isFinite(sent) ? input.openedAt.getTime() - sent : Infinity
  if (sinceSend < SEND_GRACE_MS) return { counted: false, reason: 'grace', maybeAutomatic: true }
  if (input.ip && input.senderIp && input.ip === input.senderIp) return { counted: false, reason: 'sender', maybeAutomatic: false }
  // An Apple proxy hit within minutes of sending is almost always the delivery prefetch.
  const maybeAutomatic = input.source === 'apple' && sinceSend < APPLE_PREFETCH_MS
  return { counted: true, reason: 'counted', maybeAutomatic }
}

/** The caller's IP from the proxy headers Vercel sets. */
export function requestIp(headers: Headers): string | null {
  const fwd = headers.get('x-forwarded-for')
  if (fwd) {
    const first = fwd.split(',')[0]?.trim()
    if (first) return first
  }
  return headers.get('x-real-ip')?.trim() || null
}

/** Should this send be tracked? On unless the caller says track: false. */
export function wantsTracking(value: unknown): boolean {
  return value !== false
}

/** The 43-byte transparent GIF the pixel route answers with. */
export const PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

export type TrackingFields = { tracking_token: string; tracking_sender_ip: string | null }

/** The email_logs columns for a tracked send, or none when tracking is off. */
export function trackingFields(token: string | undefined, senderIp: string | null): TrackingFields | Record<string, never> {
  return token ? { tracking_token: token, tracking_sender_ip: senderIp } : {}
}

/**
 * Insert an email_logs row with its tracking columns. Until the tracking SQL
 * (20261217220000_email_open_tracking.sql) has been run those columns don't
 * exist; the row is then stored without them, so a send is never reported as
 * failed after Gmail has already sent it.
 */
export async function insertEmailLog<R extends { error: { message?: string } | null }>(
  insert: (row: Record<string, unknown>) => PromiseLike<R>,
  row: Record<string, unknown>,
  tracking: TrackingFields | Record<string, never>
): Promise<R> {
  if (!('tracking_token' in tracking)) return insert(row)
  const res = await insert({ ...row, ...tracking })
  if (res.error && /tracking_(token|sender_ip)/.test(res.error.message ?? '')) return insert(row)
  return res
}
