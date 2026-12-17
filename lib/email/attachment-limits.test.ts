import { describe, expect, it } from 'vitest'
import { base64Bytes, formatMb } from './attachment-limits'

describe('base64Bytes', () => {
  it('counts decoded bytes, allowing for padding', () => {
    expect(base64Bytes(Buffer.from('hello').toString('base64'))).toBe(5)
    expect(base64Bytes(Buffer.from('hell').toString('base64'))).toBe(4)
    expect(base64Bytes(Buffer.from('hel').toString('base64'))).toBe(3)
    expect(base64Bytes('')).toBe(0)
  })
})

describe('formatMb', () => {
  it('shows one decimal under 10 MB', () => {
    expect(formatMb(3 * 1024 * 1024)).toBe('3.0 MB')
    expect(formatMb(18 * 1024 * 1024)).toBe('18 MB')
  })
})
