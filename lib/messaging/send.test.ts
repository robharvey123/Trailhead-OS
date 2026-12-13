import { describe, expect, it } from 'vitest'
import { dialDigits } from './phone'
import { MAX_SEND_CHARS, cleanSendText, sentMessageId } from './send'

describe('dialDigits', () => {
  it('turns UK local numbers into international digits', () => {
    expect(dialDigits('07700 900123')).toBe('447700900123')
    expect(dialDigits('+44 7700 900123')).toBe('447700900123')
    expect(dialDigits('0044 7700 900123')).toBe('447700900123')
  })
  it('keeps other country codes', () => {
    expect(dialDigits('+39 333 123 4567')).toBe('393331234567')
  })
  it('rejects non-numbers', () => {
    expect(dialDigits('')).toBeNull()
    expect(dialDigits('123')).toBeNull()
    expect(dialDigits(null)).toBeNull()
  })
})

describe('sentMessageId', () => {
  it('reads the key id from a serialised WAHA id', () => {
    expect(sentMessageId({ id: 'true_447700900123@c.us_3EB0ABC' })).toBe('3EB0ABC')
    expect(sentMessageId({ id: { _serialized: 'true_120363@g.us_3EB0DEF' } })).toBe('3EB0DEF')
  })
  it('falls back to the raw key', () => {
    expect(sentMessageId({ _data: { key: { id: '3EB0XYZ' } } })).toBe('3EB0XYZ')
    expect(sentMessageId({ key: { id: 'ABC123' } })).toBe('ABC123')
  })
  it('returns null when there is no id', () => {
    expect(sentMessageId({})).toBeNull()
  })
})

describe('cleanSendText', () => {
  it('trims and normalises line endings', () => {
    expect(cleanSendText('  hi\r\nthere  ')).toBe('hi\nthere')
  })
  it('refuses empty and oversized text', () => {
    expect(() => cleanSendText('   ')).toThrow()
    expect(() => cleanSendText(42)).toThrow()
    expect(() => cleanSendText('x'.repeat(MAX_SEND_CHARS + 1))).toThrow()
  })
})
