import { describe, expect, it } from 'vitest'
import { followUpTitle, londonToday } from './service'

describe('lead hand-off task', () => {
  it('asks for a call when there is a number, a reply when not', () => {
    expect(followUpTitle({ name: 'Dave Price', company: 'Price Electrical', phone: '+447700900123', productLabel: 'Engineer OS' })).toBe(
      'Call Dave Price (Price Electrical): Engineer OS enquiry'
    )
    expect(followUpTitle({ name: 'Sam', company: null, phone: null, productLabel: null })).toBe('Reply to Sam')
  })

  it('dates the task in London, not UTC', () => {
    expect(londonToday(new Date('2026-07-01T23:30:00Z'))).toBe('2026-07-02')
    expect(londonToday(new Date('2026-12-15T23:30:00Z'))).toBe('2026-12-15')
  })
})
