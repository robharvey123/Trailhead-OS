import { createHmac } from 'crypto'
import { describe, expect, it } from 'vitest'
import { countByIdentity, otherParties } from '../ingest'
import { verifyWahaSignature } from './client'
import { fromWaha, lidsToResolve, mapSessionStatus, messageKey, serial } from './normalise'

const SELF = '447000000001@c.us'
const STEVE = '447700900123@c.us'
const ctx = { selfId: SELF, lidPhones: new Map<string, string>() }

function msg(overrides: Record<string, unknown> = {}) {
  return {
    id: `false_${STEVE}_3EB0AAA`,
    timestamp: 1765564200,
    from: STEVE,
    to: SELF,
    fromMe: false,
    body: 'Can we move Thursday to 3pm?',
    hasMedia: false,
    _data: { notifyName: 'Steve' },
    ...overrides,
  }
}

describe('fromWaha', () => {
  it('files an own history message under the chat it came from when "to" is missing or ourselves', () => {
    const noTo = fromWaha('message.any', msg({ id: 'true_x_3EB0CCC', from: SELF, to: undefined, fromMe: true }), 'default', { ...ctx, chatId: STEVE })!
    expect(noTo.chatId).toBe(STEVE)
    const toSelf = fromWaha('message.any', msg({ id: 'true_x_3EB0DDD', from: SELF, to: '447000000001@s.whatsapp.net', fromMe: true }), 'default', { ...ctx, chatId: STEVE })!
    expect(toSelf.chatId).toBe(STEVE)
    expect(toSelf.attendees.some((a) => a.providerId === STEVE)).toBe(true)
  })

  it('reads an inbound 1:1 message', () => {
    const m = fromWaha('message.any', msg(), 'default', ctx)!
    expect(m.kind).toBe('new')
    expect(m.fromSelf).toBe(false)
    expect(m.isGroup).toBe(false)
    expect(m.chatId).toBe(STEVE)
    expect(m.messageId).toBe('3EB0AAA')
    expect(m.sender).toMatchObject({ providerId: STEVE, name: 'Steve', phone: '+447700900123' })
    expect(m.occurredAt).toBe('2025-12-12T18:30:00.000Z')
    expect(otherParties(m).map((p) => p.providerId)).toEqual([STEVE])
  })

  it('files messages Rob sent from his phone under the other person', () => {
    const m = fromWaha('message.any', msg({ id: `true_${STEVE}_3EB0BBB`, from: SELF, to: STEVE, fromMe: true }), 'default', ctx)!
    expect(m.fromSelf).toBe(true)
    expect(m.chatId).toBe(STEVE)
    expect(otherParties(m).map((p) => p.providerId)).toEqual([STEVE])
    expect(countByIdentity('whatsapp', [m], otherParties(m)).get('7700900123')).toBe(1)
  })

  it('resolves @lid ids to phone numbers', () => {
    const p = msg({ from: '1111111@lid', to: SELF, id: 'false_1111111@lid_3EB0CCC' })
    expect(lidsToResolve('message.any', p)).toEqual(['1111111@lid'])
    const m = fromWaha('message.any', p, 'default', { selfId: SELF, lidPhones: new Map([['1111111@lid', STEVE]]) })!
    expect(m.chatId).toBe(STEVE)
    expect(m.sender.phone).toBe('+447700900123')
    expect(m.messageId).toBe('3EB0CCC')
  })

  it('uses the phone a engine puts beside a lid, with no lookup', () => {
    const p = msg({ from: '1111111@lid', _data: { key: { remoteJidAlt: '447700900123@s.whatsapp.net' } } })
    expect(lidsToResolve('message.any', p)).toEqual([])
    expect(fromWaha('message.any', p, 'default', ctx)!.chatId).toBe(STEVE)
  })

  it('reads group messages with the participant as sender', () => {
    const m = fromWaha('message.any', msg({ from: '1203630@g.us', participant: STEVE, id: `false_1203630@g.us_3EB0DDD_${STEVE}` }), 'default', ctx)!
    expect(m.isGroup).toBe(true)
    expect(m.chatId).toBe('1203630@g.us')
    expect(m.sender.providerId).toBe(STEVE)
    expect(m.messageId).toBe('3EB0DDD')
  })

  it('maps edits and revokes, skips status broadcasts and unknown events', () => {
    expect(fromWaha('message.edited', msg({ editedMessageId: `false_${STEVE}_3EB0AAA`, body: 'Make it 4pm' }), 'default', ctx)).toMatchObject({ kind: 'edited', messageId: '3EB0AAA', text: 'Make it 4pm' })
    expect(fromWaha('message.revoked', { revokedMessageId: `false_${STEVE}_3EB0AAA`, before: msg() }, 'default', ctx)).toMatchObject({ kind: 'deleted', messageId: '3EB0AAA' })
    expect(fromWaha('message.any', msg({ from: 'status@broadcast' }), 'default', ctx)).toBeNull()
    expect(fromWaha('message.reaction', msg(), 'default', ctx)).toBeNull()
  })

  it('keeps media with no text', () => {
    const m = fromWaha('message.any', msg({ body: '', hasMedia: true, media: { mimetype: 'image/jpeg', filename: null } }), 'default', ctx)!
    expect(m.text).toBeNull()
    expect(m.attachments).toEqual([{ type: 'image', name: null }])
  })
})

describe('helpers', () => {
  it('serial and messageKey', () => {
    expect(serial({ _serialized: 'abc' })).toBe('abc')
    expect(serial('x')).toBe('x')
    expect(messageKey('plainid')).toBe('plainid')
  })

  it('maps session status', () => {
    expect(mapSessionStatus('WORKING', false)?.status).toBe('connected')
    expect(mapSessionStatus('SCAN_QR_CODE', false)?.status).toBe('pending')
    expect(mapSessionStatus('SCAN_QR_CODE', true)?.status).toBe('reconnect')
    expect(mapSessionStatus('FAILED', true)?.status).toBe('error')
    expect(mapSessionStatus('STARTING', true)).toBeNull()
  })

  it('verifies the webhook HMAC', () => {
    const body = '{"event":"message.any"}'
    const sig = createHmac('sha512', 'k').update(body).digest('hex')
    expect(verifyWahaSignature(body, sig, 'k')).toBe(true)
    expect(verifyWahaSignature(body, sig, 'other')).toBe(false)
    expect(verifyWahaSignature(body, null, 'k')).toBe(false)
  })
})
