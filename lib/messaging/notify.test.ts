import { describe, expect, it } from 'vitest'
import { previewText, shouldNotify } from './notify'
import type { InboundMessage } from './types'

const NOW = Date.parse('2026-12-13T19:00:00Z')
function msg(o: Partial<InboundMessage> = {}): InboundMessage {
  return {
    channel: 'whatsapp',
    externalAccountId: 'default',
    kind: 'new',
    chatId: '447700900123@c.us',
    chatName: null,
    isGroup: false,
    messageId: 'ABC',
    text: 'Can we move Thursday?',
    attachments: [],
    occurredAt: '2026-12-13T18:59:00Z',
    fromSelf: false,
    sender: { providerId: '447700900123@c.us', name: 'Steve', phone: '+447700900123', profileUrl: null, isSelf: false },
    attendees: [],
    ...o,
  }
}

describe('shouldNotify', () => {
  it('fires for a fresh, newly stored message from someone else', () => {
    expect(shouldNotify(msg(), 1, NOW)).toBe(true)
  })
  it('stays quiet for own messages, duplicates, edits and old history', () => {
    expect(shouldNotify(msg({ fromSelf: true }), 1, NOW)).toBe(false)
    expect(shouldNotify(msg(), 0, NOW)).toBe(false)
    expect(shouldNotify(msg({ kind: 'edited' }), 1, NOW)).toBe(false)
    expect(shouldNotify(msg({ occurredAt: '2026-12-13T17:00:00Z' }), 1, NOW)).toBe(false)
  })
})

describe('previewText', () => {
  it('shortens long text and labels media', () => {
    expect(previewText(msg({ text: 'x'.repeat(200) })).length).toBe(140)
    expect(previewText(msg({ text: null, attachments: [{ type: 'image', name: null }] }))).toBe('📷 Photo')
  })
})
