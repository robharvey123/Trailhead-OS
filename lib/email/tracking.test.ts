import { describe, expect, it } from 'vitest'
import {
  addTrackingPixel,
  classifyOpen,
  decideOpen,
  insertEmailLog,
  isTrackingToken,
  newTrackingToken,
  requestIp,
  stripTrackingPixels,
  trackingFields,
  wantsTracking,
} from './tracking'
import { openStatusLabel, openStatusOf } from './open-status'
import { buildRawMessage } from '@/lib/google/gmail'

const ORIGIN = 'https://app.example.test'

function decodeParts(raw: string): string {
  const mime = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
  // Decode every base64 body part so the test can look inside.
  return mime.split(/\r\n\r\n/).map((chunk) => {
    const body = chunk.split(/\r\n--/)[0].replace(/\r\n/g, '')
    try { return Buffer.from(body, 'base64').toString('utf8') } catch { return '' }
  }).join('\n')
}

describe('tracking tokens', () => {
  it('makes unguessable url-safe tokens', () => {
    const a = newTrackingToken()
    const b = newTrackingToken()
    expect(a).not.toBe(b)
    expect(isTrackingToken(a)).toBe(true)
    expect(isTrackingToken('../../etc')).toBe(false)
    expect(isTrackingToken('short')).toBe(false)
  })
})

describe('pixel html', () => {
  it('goes before </body> and strips back out', () => {
    const html = '<!DOCTYPE html><html><body><p>Hi</p></body></html>'
    const withPixel = addTrackingPixel(html, 'abcdefghijklmnopqrstuv', ORIGIN)
    expect(withPixel).toContain(`<img src="${ORIGIN}/api/t/o/abcdefghijklmnopqrstuv"`)
    expect(withPixel.indexOf('/api/t/o/')).toBeLessThan(withPixel.indexOf('</body>'))
    expect(stripTrackingPixels(withPixel)).toBe(html)
  })

  it('leaves ordinary images alone', () => {
    const html = '<p><img src="https://cdn.example.com/logo.png" alt="logo"></p>'
    expect(stripTrackingPixels(html)).toBe(html)
  })

  it('only the sent HTML part carries the pixel, never the stored copy', () => {
    const token = newTrackingToken()
    const out = buildRawMessage({ to: 'a@b.test', subject: 'Hi', body: '<p>Hello</p>', trackingToken: token })
    expect(out.html).not.toContain('/api/t/o/')
    expect(out.text).not.toContain('/api/t/o/')
    expect(decodeParts(out.raw)).toContain(`/api/t/o/${token}`)
    const untracked = buildRawMessage({ to: 'a@b.test', subject: 'Hi', body: '<p>Hello</p>' })
    expect(decodeParts(untracked.raw)).not.toContain('/api/t/o/')
  })
})

describe('classifyOpen', () => {
  it('names the mail system', () => {
    expect(classifyOpen('Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)')).toBe('gmail')
    expect(classifyOpen('Mozilla/5.0')).toBe('apple')
    expect(classifyOpen('Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0)')).toBe('outlook')
    expect(classifyOpen('YahooMailProxy; https://help.yahoo.com/kb/yahoo-mail-proxy-SLN28749.html')).toBe('yahoo')
    expect(classifyOpen('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148')).toBe('client')
  })
})

describe('decideOpen', () => {
  const sentAt = '2026-12-17T10:00:00.000Z'
  const at = (ms: number) => new Date(Date.parse(sentAt) + ms)

  it('ignores hits straight after sending', () => {
    expect(decideOpen({ sentAt, openedAt: at(5_000), ip: '1.2.3.4', senderIp: null, source: 'gmail' })).toMatchObject({ counted: false, reason: 'grace' })
  })
  it('ignores the sender opening their own copy', () => {
    expect(decideOpen({ sentAt, openedAt: at(3_600_000), ip: '9.9.9.9', senderIp: '9.9.9.9', source: 'client' })).toMatchObject({ counted: false, reason: 'sender' })
  })
  it('counts a Gmail open', () => {
    expect(decideOpen({ sentAt, openedAt: at(3_600_000), ip: '66.249.1.1', senderIp: '9.9.9.9', source: 'gmail' })).toEqual({ counted: true, reason: 'counted', maybeAutomatic: false })
  })
  it('flags an early Apple proxy hit as maybe automatic', () => {
    expect(decideOpen({ sentAt, openedAt: at(60_000), ip: '17.1.1.1', senderIp: null, source: 'apple' })).toMatchObject({ counted: true, maybeAutomatic: true })
    expect(decideOpen({ sentAt, openedAt: at(3_600_000), ip: '17.1.1.1', senderIp: null, source: 'apple' })).toMatchObject({ counted: true, maybeAutomatic: false })
  })
})

describe('helpers', () => {
  it('reads the first forwarded IP', () => {
    expect(requestIp(new Headers({ 'x-forwarded-for': '81.2.3.4, 10.0.0.1' }))).toBe('81.2.3.4')
    expect(requestIp(new Headers({ 'x-real-ip': '81.2.3.5' }))).toBe('81.2.3.5')
    expect(requestIp(new Headers())).toBeNull()
  })
  it('tracks unless told not to', () => {
    expect(wantsTracking(undefined)).toBe(true)
    expect(wantsTracking(true)).toBe(true)
    expect(wantsTracking(false)).toBe(false)
  })
  it('stores the row without tracking columns before the SQL has run', async () => {
    const calls: Array<Record<string, unknown>> = []
    const insert = async (row: Record<string, unknown>) => {
      calls.push(row)
      return { error: 'tracking_token' in row ? { message: 'column "tracking_token" of relation "email_logs" does not exist' } : null }
    }
    const res = await insertEmailLog(insert, { subject: 'x' }, trackingFields('abcdefghijklmnopqrstuv', '1.1.1.1'))
    expect(res.error).toBeNull()
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual({ subject: 'x' })
  })
})

describe('open status', () => {
  it('reads the roll-up', () => {
    expect(openStatusOf({ tracked: false, open_count: 0, opens_maybe_automatic: false })).toBeNull()
    expect(openStatusOf({ tracked: true, open_count: 0, opens_maybe_automatic: false })).toBe('unopened')
    expect(openStatusOf({ tracked: true, open_count: 2, opens_maybe_automatic: true })).toBe('maybe')
    expect(openStatusOf({ tracked: true, open_count: 2, opens_maybe_automatic: false })).toBe('opened')
  })
  it('labels sent mail only', () => {
    expect(openStatusLabel({ direction: 'inbound', tracked: true, open_count: 1, opens_maybe_automatic: false, last_opened_at: null })).toBeNull()
    expect(openStatusLabel({ direction: 'outbound', tracked: true, open_count: 3, opens_maybe_automatic: false, last_opened_at: null })?.label).toBe('Opened 3 times')
    expect(openStatusLabel({ direction: 'outbound', tracked: true, open_count: 1, opens_maybe_automatic: false, last_opened_at: null })?.label).toBe('Opened once')
  })
})
