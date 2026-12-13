import { describe, expect, it } from 'vitest'
import { formatPhone, phoneKey, whatsappPhone } from './phone'

describe('phoneKey', () => {
  it('matches UK national, international and WhatsApp forms', () => {
    const k = '7700900123'
    expect(phoneKey('07700 900123')).toBe(k)
    expect(phoneKey('+44 (0)7700 900123')).toBe(k)
    expect(phoneKey('+44 7700 900123')).toBe(k)
    expect(phoneKey('00447700900123')).toBe(k)
    expect(phoneKey('447700900123@s.whatsapp.net')).toBe(k)
  })
  it('returns null for short or empty values', () => {
    expect(phoneKey(null)).toBeNull()
    expect(phoneKey('')).toBeNull()
    expect(phoneKey('ext 123')).toBeNull()
  })
})

describe('whatsappPhone', () => {
  it('reads the number from personal JIDs only', () => {
    expect(whatsappPhone('447700900123@s.whatsapp.net')).toBe('+447700900123')
    expect(whatsappPhone('447700900123@c.us')).toBe('+447700900123')
    expect(whatsappPhone('+44 7700 900123')).toBe('+447700900123')
    expect(whatsappPhone('120363025246125486@g.us')).toBeNull()
    expect(whatsappPhone('123456789012345@lid')).toBeNull()
    expect(whatsappPhone(null)).toBeNull()
  })
})

describe('formatPhone', () => {
  it('spaces UK mobiles and leaves others alone', () => {
    expect(formatPhone('+447700900123')).toBe('+44 7700 900123')
    expect(formatPhone('+33612345678')).toBe('+33612345678')
    expect(formatPhone(null)).toBe('')
  })
})
