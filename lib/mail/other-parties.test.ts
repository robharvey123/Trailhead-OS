import { describe, expect, it } from 'vitest'
import { otherParties } from './other-parties'

describe('otherParties', () => {
  const self = new Set(['rob@trailheadholdings.uk'])

  it('drops our own address and dedupes, case-insensitively', () => {
    expect(
      otherParties(
        { from_address: 'CBO@saml.in', to_addresses: ['rob@trailheadholdings.uk', 'cbo@saml.in'], cc_addresses: ['md@saml.in'] },
        self
      )
    ).toEqual(['cbo@saml.in', 'md@saml.in'])
  })

  it('pulls the address out of "Name <a@b>" and skips blanks', () => {
    expect(otherParties({ from_address: 'Ashish <cbo@saml.in>', to_addresses: [''], cc_addresses: null }, self)).toEqual(['cbo@saml.in'])
  })
})
