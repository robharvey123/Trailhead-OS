import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/anthropic/client', () => ({ anthropic: {}, ANTHROPIC_MODELS: { HAIKU: 'haiku' } }))

import { splitAddress } from './service'

describe('splitAddress', () => {
  it('splits a UK postcode off the end', () => {
    expect(splitAddress('Unit 4, Brook Street, Brentwood CM14 4AB')).toEqual({ address_line1: 'Unit 4, Brook Street, Brentwood', postcode: 'CM14 4AB' })
    expect(splitAddress('1 High St, Belper, de561ab')).toEqual({ address_line1: '1 High St, Belper', postcode: 'DE56 1AB' })
  })
  it('keeps an address with no postcode whole', () => {
    expect(splitAddress('Via Roma 1, Milano')).toEqual({ address_line1: 'Via Roma 1, Milano', postcode: null })
    expect(splitAddress('  ')).toEqual({ address_line1: null, postcode: null })
  })
})
