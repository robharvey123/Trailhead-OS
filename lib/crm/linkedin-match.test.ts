import { describe, expect, it } from 'vitest'
import {
  companyFits,
  companyWords,
  connectedOn,
  connectionsCsvBody,
  matchContacts,
  nameKey,
  parseConnectionsPage,
  type NetworkPerson,
} from './linkedin-match'

const person = (slug: string, full: string, extra: Partial<NetworkPerson> = {}): NetworkPerson => ({
  profile_url: `https://www.linkedin.com/in/${slug}`,
  full_name: full,
  ...extra,
})

describe('nameKey', () => {
  it('keeps first and last name only', () => {
    expect(nameKey('Jane Smith')).toBe('jane smith')
    expect(nameKey('Dr. Jane Mary Smith')).toBe('jane smith')
    expect(nameKey('Jane Smith, CFA')).toBe('jane smith')
    expect(nameKey('Jane Smith MBA')).toBe('jane smith')
    expect(nameKey('José Núñez 🏏')).toBe('jose nunez')
    expect(nameKey("Seán O'Brien (he/him)")).toBe('sean obrien')
  })
  it('needs two parts', () => {
    expect(nameKey('Jane')).toBeNull()
    expect(nameKey(null)).toBeNull()
  })
})

describe('company matching', () => {
  it('drops legal words', () => {
    expect(companyWords('The Acme Group Ltd')).toEqual(['acme'])
    expect(companyWords('BP plc')).toEqual(['bp'])
    expect(companyWords('Ltd')).toEqual([])
  })
  it('finds the company in title or headline', () => {
    expect(companyFits(['Acme Plumbing Ltd'], person('j', 'J S', { headline: 'Director at Acme Plumbing' }))).toBe(true)
    expect(companyFits(['Wide Advocacy Srl'], person('j', 'J S', { company: 'Advocacy Wide' }))).toBe(true)
    expect(companyFits(['Acme'], person('j', 'J S', { headline: 'Head of Sales at Acmeco' }))).toBe(false)
    expect(companyFits([null, 'Qola'], person('j', 'J S', { position: 'Commercial lead', company: 'Qola' }))).toBe(true)
  })
})

describe('matchContacts', () => {
  const people = [
    person('jane-smith-1', 'Jane Smith', { headline: 'Buyer at Acme Retail' }),
    person('tom-jones', 'Tom Jones', { email: 'tom@example.com' }),
    person('sam-lee-a', 'Sam Lee', { headline: 'Engineer at Foo' }),
    person('sam-lee-b', 'Sam Lee', { headline: 'Teacher' }),
    person('ali-khan', 'Ali Khan', { headline: 'Founder at Newco' }),
    person('pat-doe', 'Pat Doe'),
  ]

  it('applies email and name plus company matches', () => {
    const m = matchContacts(
      [
        { id: 'c1', name: 'Jane Smith', email: null, company: 'Acme Retail Ltd' },
        { id: 'c2', name: 'Thomas Jones', email: 'TOM@example.com', company: null },
      ],
      people
    )
    expect(m).toEqual([
      expect.objectContaining({ contact_id: 'c1', profile_url: 'https://www.linkedin.com/in/jane-smith-1', confidence: 'high' }),
      expect.objectContaining({ contact_id: 'c2', profile_url: 'https://www.linkedin.com/in/tom-jones', confidence: 'exact' }),
    ])
  })

  it('uses the account name too', () => {
    const m = matchContacts([{ id: 'c1', name: 'Jane Smith', email: null, company: null, account_name: 'Acme Retail' }], people)
    expect(m[0].confidence).toBe('high')
  })

  it('suggests rather than applies when unsure', () => {
    const m = matchContacts(
      [
        { id: 'c1', name: 'Pat Doe', email: null, company: 'Somewhere' },
        { id: 'c2', name: 'Sam Lee', email: null, company: null },
        { id: 'c3', name: 'Ali Khan', email: null, company: 'Oldco' },
      ],
      people
    )
    expect(m.filter((x) => x.contact_id === 'c1').map((x) => x.confidence)).toEqual(['medium'])
    expect(m.filter((x) => x.contact_id === 'c2').map((x) => x.confidence)).toEqual(['low', 'low'])
    expect(m.find((x) => x.contact_id === 'c3')).toMatchObject({ confidence: 'low', reason: expect.stringContaining('different company') })
  })

  it('never gives one profile to two contacts as a sure match', () => {
    const m = matchContacts(
      [
        { id: 'c1', name: 'Jane Smith', email: null, company: 'Acme Retail' },
        { id: 'c2', name: 'Jane Smith', email: null, company: 'Acme Retail' },
      ],
      people
    )
    expect(m.filter((x) => x.confidence === 'high')).toHaveLength(1)
  })

  it('skips profiles already on a contact', () => {
    const m = matchContacts([{ id: 'c1', name: 'Pat Doe', email: null, company: null }], people, {
      taken: new Set(['https://www.linkedin.com/in/pat-doe']),
    })
    expect(m).toEqual([])
  })
})

describe('parseConnectionsPage', () => {
  it('reads a normalised response and skips self', () => {
    const body = {
      data: { '*elements': ['urn:li:fsd_connection:1'] },
      included: [
        { $type: 'com.linkedin.voyager.dash.relationships.Connection', createdAt: 1765000000000, connectedMember: 'urn:li:fsd_profile:ACoA1' },
        { $type: 'com.linkedin.voyager.dash.identity.profile.Profile', entityUrn: 'urn:li:fsd_profile:ACoA1', publicIdentifier: 'jane-smith-1', firstName: 'Jane', lastName: 'Smith', headline: 'Buyer' },
        { $type: 'com.linkedin.voyager.dash.identity.profile.Profile', entityUrn: 'urn:li:fsd_profile:ME', publicIdentifier: 'rob', firstName: 'Rob', lastName: 'H' },
      ],
    }
    expect(parseConnectionsPage(body, 'ME')).toEqual([
      { member_id: 'ACoA1', public_id: 'jane-smith-1', first_name: 'Jane', last_name: 'Smith', headline: 'Buyer', connected_at: new Date(1765000000000).toISOString() },
    ])
  })
  it('reads a nested response', () => {
    const body = { elements: [{ createdAt: 5, connectedMemberResolutionResult: { entityUrn: 'urn:li:fsd_profile:X', publicIdentifier: 'x-y', firstName: 'X', lastName: 'Y' } }] }
    expect(parseConnectionsPage(body)).toMatchObject([{ public_id: 'x-y', member_id: 'X', connected_at: new Date(5).toISOString() }])
  })
})

describe('Connections.csv', () => {
  it('skips the notes before the header', () => {
    const text = '﻿Notes:\n"When exporting..."\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nJane,Smith,https://www.linkedin.com/in/jane,,Acme,Buyer,14 Dec 2026\n'
    expect(connectionsCsvBody(text)?.startsWith('First Name,')).toBe(true)
    expect(connectionsCsvBody('a,b\n1,2')).toBeNull()
    expect(connectedOn('14 Dec 2026')).toBe('2026-12-14T12:00:00.000Z')
    expect(connectedOn('')).toBeNull()
  })
})
