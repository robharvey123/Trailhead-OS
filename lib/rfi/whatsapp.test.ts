import { describe, expect, it } from 'vitest'
import { waNumber, whatsappMessage, whatsappUrl } from '@/lib/rfi/whatsapp'

describe('waNumber', () => {
  it.each([
    ['07700 900123', '447700900123'],
    ['+44 7700 900123', '447700900123'],
    ['+44 (0)7700 900123', '447700900123'],
    ['0044 7700 900123', '447700900123'],
    ['447700900123', '447700900123'],
    ['+353 85 123 4567', '353851234567'],
  ])('%s becomes %s', (raw, expected) => {
    expect(waNumber(raw)).toBe(expected)
  })

  it.each([null, '', 'n/a', '123'])('rejects %s', (raw) => {
    expect(waNumber(raw)).toBeNull()
  })
})

describe('whatsappMessage', () => {
  const msg = whatsappMessage({ recipientName: 'Sam Patel', title: 'Website information request', fromName: 'Rob Harvey', url: 'https://example.com/rfi/abc', dueDate: '2026-12-11' })

  it('greets by first name, includes the link and the due date', () => {
    expect(msg).toContain('Hi Sam,')
    expect(msg).toContain('https://example.com/rfi/abc')
    expect(msg).toContain('Friday 11 December')
    expect(msg).toContain('Thanks, Rob')
  })

  it('has no en or em dashes', () => {
    expect(msg).not.toMatch(/[–—]/)
  })
})

describe('whatsappUrl', () => {
  it('targets the number when there is one', () => {
    expect(whatsappUrl('07700 900123', 'Hi there')).toBe('https://wa.me/447700900123?text=Hi%20there')
  })
  it('leaves the number off so WhatsApp asks for the chat', () => {
    expect(whatsappUrl(null, 'Hi')).toBe('https://wa.me/?text=Hi')
  })
})
