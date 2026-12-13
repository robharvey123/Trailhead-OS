import { describe, expect, it } from 'vitest'
import {
  extractPhones,
  extractWebsite,
  mergeSignature,
  nameFromLocalPart,
  parseEmailContact,
  signatureBlock,
  stripQuoted,
  tidyName,
  threadParticipants,
  tidyPhone,
  type ThreadMessage,
} from './email-signature'

const typical = `Hi Rob,

Thanks for the call earlier. Happy to look at the listing fee proposal next week.

Kind regards,

Jane Smith
Operations Director
Acme Plumbing Ltd
T: 01277 123456 | M: 07700 900123
www.acmeplumbing.co.uk
linkedin.com/in/jane-smith-123
Unit 4, Brook Street, Brentwood CM14 4AB

This email is confidential and intended for the recipient only.

On Tue, 9 Dec 2026 at 10:02, Rob Harvey <rob@trailheadholdings.uk> wrote:
> Hi Jane, great to speak.
> Rob Harvey | Director | 07999 111222`

describe('stripQuoted', () => {
  it('cuts at the quoted reply', () => {
    expect(stripQuoted(typical)).not.toContain('07999')
    expect(stripQuoted(typical)).toContain('Jane Smith')
  })
  it('cuts at a wrapped Gmail "On ... wrote:" line', () => {
    const body = 'Yes please\n\nOn Tue, 9 Dec 2026 at 10:02, Rob Harvey <\nrob@trailheadholdings.uk> wrote:\n> old'
    expect(stripQuoted(body)).toBe('Yes please')
  })
  it('cuts at Outlook headers and "Sent from my iPhone"', () => {
    expect(stripQuoted('Fine by me\nSent from my iPhone\n\nFrom: Rob\nSent: Monday')).toBe('Fine by me')
    expect(stripQuoted('Ok\n-----Original Message-----\nFrom: x')).toBe('Ok')
  })
})

describe('signatureBlock', () => {
  it('starts after the sign-off', () => {
    expect(signatureBlock(typical)[0]).toBe('Jane Smith')
  })
  it('starts after a -- delimiter', () => {
    expect(signatureBlock('Body text\n-- \nBob Jones\nBuyer')).toEqual(['Bob Jones', 'Buyer'])
  })
  it('falls back to the last lines', () => {
    expect(signatureBlock('One\nTwo\nThree')).toEqual(['One', 'Two', 'Three'])
  })
})

describe('phones', () => {
  it('formats UK numbers', () => {
    expect(tidyPhone('07700900123')).toBe('07700 900123')
    expect(tidyPhone('+44 (0)7700 900123')).toBe('+44 7700 900123')
    expect(tidyPhone('020 7946 0000')).toBe('020 7946 0000')
    expect(tidyPhone('0044 1277 123456')).toBe('+44 1277 123456')
    expect(tidyPhone('12345')).toBeNull()
  })
  it('splits labelled office and mobile on one line', () => {
    expect(extractPhones(['T: 01277 123456 | M: 07700 900123'])).toEqual({ phone: '01277 123456', mobile: '07700 900123' })
  })
  it('treats an unlabelled 07 number as a mobile and skips fax', () => {
    expect(extractPhones(['07700 900123', 'Fax: 01277 999999'])).toEqual({ phone: null, mobile: '07700 900123' })
  })
  it('does not read a postcode or a date as a number', () => {
    expect(extractPhones(['Brentwood CM14 4AB', '9 Dec 2026'])).toEqual({ phone: null, mobile: null })
  })
})

describe('website', () => {
  it('ignores social links and email domains, prefers the sender domain', () => {
    expect(extractWebsite(['jane@acme.co.uk', 'linkedin.com/in/jane', 'www.other.com', 'acme.co.uk/contact'], 'acme.co.uk')).toBe('https://acme.co.uk')
  })
  it('returns null when there is only an email', () => {
    expect(extractWebsite(['E: jane@acme.co.uk'], 'acme.co.uk')).toBeNull()
  })
})

describe('names', () => {
  it('tidies display names', () => {
    expect(tidyName('"Smith, Jane"')).toBe('Jane Smith')
    expect(tidyName('JANE SMITH')).toBe('Jane Smith')
    expect(tidyName('jane@acme.co.uk')).toBeNull()
  })
  it('reads a name from a first.last address only', () => {
    expect(nameFromLocalPart('jane.smith@acme.co.uk')).toBe('Jane Smith')
    expect(nameFromLocalPart('info@acme.co.uk')).toBeNull()
    expect(nameFromLocalPart('jsmith@acme.co.uk')).toBeNull()
  })
})

describe('parseEmailContact', () => {
  it('reads a typical signature', () => {
    expect(parseEmailContact({ body: typical, fromName: 'Jane Smith', fromEmail: 'jane@acmeplumbing.co.uk' })).toEqual({
      name: 'Jane Smith',
      role: 'Operations Director',
      company: 'Acme Plumbing Ltd',
      phone: '01277 123456',
      mobile: '07700 900123',
      website: 'https://acmeplumbing.co.uk',
      linkedin_url: 'https://www.linkedin.com/in/jane-smith-123',
      address: 'Unit 4, Brook Street, Brentwood CM14 4AB',
    })
  })

  it('reads "Role | Company" on one line', () => {
    const r = parseEmailContact({
      body: 'Sounds good.\n\nBest,\nTom Baker\nHead of Buying | Northern Wholesale\nMob: +44 7911 123456',
      fromName: 'Tom Baker',
      fromEmail: 'tom@northernwholesale.com',
    })
    expect(r.role).toBe('Head of Buying')
    expect(r.company).toBe('Northern Wholesale')
    expect(r.mobile).toBe('+44 7911 123456')
  })

  it('reads the role from the name line', () => {
    const r = parseEmailContact({ body: 'Ok\n\nThanks\nSam Lee - Club Secretary\nOakfield Cricket Club', fromName: 'Sam Lee', fromEmail: 'sam@oakfieldcc.co.uk' })
    expect(r.role).toBe('Club Secretary')
    expect(r.company).toBe('Oakfield Cricket Club')
  })

  it('finds a company that matches the email domain without a Ltd suffix', () => {
    const r = parseEmailContact({ body: 'Hi\n\nCheers\nMark\nBrightfire\n01234 567890', fromName: 'Mark Evans', fromEmail: 'mark@brightfire.co.uk' })
    expect(r.company).toBe('Brightfire')
    expect(r.phone).toBe('01234 567890')
  })

  it('falls back to the header when there is no signature', () => {
    const r = parseEmailContact({ body: 'Yes, Thursday works.', fromName: null, fromEmail: 'amy.jones@gmail.com' })
    expect(r.name).toBe('Amy Jones')
    expect(r.company).toBeNull()
    expect(r.phone).toBeNull()
  })

  it('ignores the disclaimer and does not take the quoted sender details', () => {
    const r = parseEmailContact({ body: typical, fromName: 'Jane Smith', fromEmail: 'jane@acmeplumbing.co.uk' })
    expect(JSON.stringify(r)).not.toContain('07999')
    expect(r.company).not.toMatch(/confidential/i)
  })
})

describe('mergeSignature', () => {
  it('keeps rule phones and lets the model fill role and company', () => {
    const rules = parseEmailContact({ body: 'Hi\n\nThanks\nMark\n07700 900123', fromName: 'Mark Evans', fromEmail: 'mark@x.co.uk' })
    const merged = mergeSignature(rules, { role: 'Founder', company: 'X Ltd', mobile: '07000 000000', website: 'x.co.uk' })
    expect(merged.mobile).toBe('07700 900123')
    expect(merged.role).toBe('Founder')
    expect(merged.company).toBe('X Ltd')
    expect(merged.website).toBe('https://x.co.uk')
  })
})

describe('threadParticipants', () => {
  const msg = (over: Partial<ThreadMessage>): ThreadMessage => ({
    direction: 'inbound', from_address: '', from_name: null, to_addresses: [], cc_addresses: [], received_at: null, sent_at: null, created_at: '2026-12-01T10:00:00Z', ...over,
  })
  it('puts the latest outside sender first and leaves out the team and our own domains', () => {
    const people = threadParticipants(
      [
        msg({ from_address: 'jane@acme.co.uk', from_name: 'Jane Smith', to_addresses: ['rob@trailheadholdings.uk'], received_at: '2026-12-01T10:00:00Z' }),
        msg({ direction: 'outbound', from_address: 'rob@trailheadholdings.uk', to_addresses: ['jane@acme.co.uk'], cc_addresses: ['Tom <tom@acme.co.uk>', 'fran@gmail.com'], sent_at: '2026-12-02T10:00:00Z' }),
        msg({ from_address: 'Bob@Acme.co.uk', from_name: 'Bob', to_addresses: ['hello@mvpcricket.app'], received_at: '2026-12-03T10:00:00Z' }),
      ],
      new Set(['fran@gmail.com'])
    )
    expect(people).toEqual([
      { email: 'bob@acme.co.uk', name: 'Bob', inbound: true },
      { email: 'jane@acme.co.uk', name: 'Jane Smith', inbound: true },
      { email: 'tom@acme.co.uk', name: null, inbound: false },
    ])
  })
})
