import { describe, expect, it } from 'vitest'
import {
  classifyInboundEmail,
  companyFromDomain,
  guessProduct,
  isIgnored,
  linkedInSearchUrl,
  normaliseLinkedInUrl,
  parseFormNotification,
  sizeBand,
  type DetectContext,
} from './detect'

const ctx: DetectContext = {
  selfEmails: new Set(['rob@trailheadholdings.uk', 'fran@trailheadholdings.uk', 'fran@personal.co.uk']),
  knownEmails: new Set(['known@client.co.uk']),
  ignore: new Set(['spammy.com', 'pest@example.org']),
}

const cricketForm = {
  from_address: 'noreply@mvpcricket.app',
  subject: 'New club enquiry: Mossley Hill Cricket Club',
  labels: ['IMPORTANT', 'CATEGORY_UPDATES', 'INBOX'],
  body_text:
    "Name: Adam Roberts\nClub: Mossley Hill Cricket Club\nEmail: adam.roberts@example.co.uk\nRole: Treasurer\n\nWe're interested in Premier.\n\nOpen in admin: https://mvpcricket.app/admin/enquiries?id=a9c23d16",
}

const golfForm = {
  from_address: 'hello@mvpgolf.app',
  subject: 'New MVP Golf enquiry: Testers',
  labels: ['CATEGORY_UPDATES', 'INBOX'],
  body_text:
    'MVP Golf\n\nA SOCIETY HAS ASKED ABOUT EARLY ACCESS\n\nTesters\nJo Bloggs, jo@example.com\n\nRole: Organiser\nMembers: Under 20\nPayments today: A mix\n\nCame from: direct or unknown\n\nOpen enquiries https://mvpgolf.app/admin/enquiries\n\nReply to this email to answer Jo Bloggs directly.',
}

const engineerForm = {
  from_address: 'noreply@engineeros.uk',
  subject: '[Engineer OS] warning: New contact enquiry from Sam Sparks',
  labels: ['CATEGORY_UPDATES', 'INBOX'],
  body_text:
    'New contact enquiry from Sam Sparks\n\nNEW CONTACT ENQUIRY FROM SAM SPARKS\n\nNew support request (contact) Name: Sam Sparks Email: sam@sparks-electrical.co.uk Company: Sparks Electrical Page: https://www.engineeros.uk/contact Message: Can I import my jobs from Tradify?\n\nOpen in platform admin https://admin.engineeros.uk/platform/support/a96c',
}

describe('parseFormNotification', () => {
  it('reads the MVP Cricket club enquiry', () => {
    const lead = parseFormNotification(cricketForm, ctx)
    expect(lead).toMatchObject({
      source: 'form_email',
      email: 'adam.roberts@example.co.uk',
      name: 'Adam Roberts',
      company: 'Mossley Hill Cricket Club',
      role: 'Treasurer',
      product: 'mvp-cricket',
    })
    expect(lead?.message).toBe("We're interested in Premier.")
  })

  it('reads the MVP Golf society layout without labels', () => {
    const lead = parseFormNotification(golfForm, ctx)
    expect(lead).toMatchObject({ email: 'jo@example.com', name: 'Jo Bloggs', company: 'Testers', role: 'Organiser', product: 'mvp-golf' })
    expect(lead?.message).toContain('Members: Under 20')
  })

  it('reads the run-together Engineer OS contact alert', () => {
    const lead = parseFormNotification(engineerForm, ctx)
    expect(lead).toMatchObject({
      email: 'sam@sparks-electrical.co.uk',
      name: 'Sam Sparks',
      company: 'Sparks Electrical',
      product: 'engineer-os',
      message: 'Can I import my jobs from Tradify?',
    })
  })

  it('ignores reply notices and non-enquiry alerts', () => {
    expect(parseFormNotification({ ...engineerForm, subject: '[Engineer OS] warning: someone replied: Re: your enquiry' }, ctx)).toBeNull()
    expect(parseFormNotification({ ...cricketForm, subject: 'Weekly digest' }, ctx)).toBeNull()
  })
})

describe('classifyInboundEmail', () => {
  const person = {
    from_address: 'jane@acme-plumbing.co.uk',
    from_name: 'Jane Smith',
    to_addresses: ['hello@engineeros.uk'],
    subject: 'Question about pricing',
    body_text: 'Hi Rob, how does it work for a two van business?\n\nOn Tue, Rob wrote:\n> earlier',
    labels: ['INBOX', 'UNREAD'],
  }

  it('turns a new person into a lead with company and product', () => {
    const r = classifyInboundEmail(person, ctx)
    expect('lead' in r && r.lead).toMatchObject({
      source: 'email',
      email: 'jane@acme-plumbing.co.uk',
      name: 'Jane Smith',
      company: 'Acme Plumbing',
      product: 'engineer-os',
      message: 'Hi Rob, how does it work for a two van business?',
    })
  })

  it('routes form notifications through the parser', () => {
    const r = classifyInboundEmail(cricketForm, ctx)
    expect('lead' in r && r.lead.email).toBe('adam.roberts@example.co.uk')
  })

  it.each([
    [{ ...person, from_address: 'known@client.co.uk' }, 'existing contact'],
    [{ ...person, from_address: 'fran@trailheadholdings.uk' }, 'own domain'],
    [{ ...person, from_address: 'fran@personal.co.uk' }, 'team member'],
    [{ ...person, from_address: 'someone@mail.spammy.com' }, 'ignored'],
    [{ ...person, from_address: 'pest@example.org' }, 'ignored'],
    [{ ...person, labels: ['INBOX', 'CATEGORY_PROMOTIONS'] }, 'bulk category'],
    [{ ...person, from_address: 'billing@stripe.com' }, 'vendor'],
    [{ ...person, from_address: 'no-reply@acme.com' }, 'automated sender'],
    [{ ...person, from_address: 'jane@news.brand.com' }, 'bulk sender domain'],
    [{ ...person, body_text: 'Big sale!\nUnsubscribe here' }, 'newsletter'],
    [{ ...person, subject: 'Automatic reply: Question' }, 'automated subject'],
    [{ ...person, from_address: 'hello@brand.co.uk', labels: ['INBOX', 'CATEGORY_UPDATES'] }, 'shared inbox mailshot'],
    [{ ...person, from_address: 'noreply@mvpcricket.app', subject: 'Your login code' }, 'own domain'],
  ])('skips %#', (email, reason) => {
    expect(classifyInboundEmail(email, ctx)).toEqual({ skip: reason })
  })

  it('keeps a sole trader on a free mail address, with no company guessed', () => {
    const r = classifyInboundEmail({ ...person, from_address: 'dave.sparks@gmail.com', from_name: 'Dave' }, ctx)
    expect('lead' in r && r.lead).toMatchObject({ email: 'dave.sparks@gmail.com', company: null })
  })

  it('drops a brand display name', () => {
    const r = classifyInboundEmail({ ...person, from_name: 'Acme Team' }, ctx)
    expect('lead' in r && r.lead.name).toBeNull()
  })
})

describe('helpers', () => {
  it('guesses the product from keywords when the address does not say', () => {
    expect(guessProduct({ to_addresses: ['rob@trailheadholdings.uk'], subject: 'Our cricket club', body_text: '' })).toBe('mvp-cricket')
    expect(guessProduct({ to_addresses: ['rob@trailheadholdings.uk'], subject: 'Hello', body_text: 'nothing' })).toBeNull()
  })

  it('names a company from its domain', () => {
    expect(companyFromDomain('acme-plumbing.co.uk')).toBe('Acme Plumbing')
    expect(companyFromDomain('sub.brightfire.com')).toBe('Brightfire')
    expect(companyFromDomain('gmail.com')).toBeNull()
  })

  it('matches ignore patterns by address and by domain', () => {
    expect(isIgnored('a@x.spammy.com', new Set(['spammy.com']))).toBe(true)
    expect(isIgnored('a@notspammy.com', new Set(['spammy.com']))).toBe(false)
  })

  it('bands company sizes', () => {
    expect(sizeBand('1-10')).toBe('1-10')
    expect(sizeBand('11-50')).toBe('11-50')
    expect(sizeBand('1001-5000')).toBe('500+')
    expect(sizeBand(150)).toBe('51-200')
    expect(sizeBand(null)).toBeNull()
  })

  it('normalises LinkedIn URLs and rejects anything else', () => {
    expect(normaliseLinkedInUrl('linkedin.com/in/jane-smith-123')).toBe('https://www.linkedin.com/in/jane-smith-123')
    expect(normaliseLinkedInUrl('https://uk.linkedin.com/in/jane-smith/?trk=x')).toBe('https://www.linkedin.com/in/jane-smith')
    expect(normaliseLinkedInUrl('https://www.linkedin.com/company/acme', 'company')).toBe('https://www.linkedin.com/company/acme')
    expect(normaliseLinkedInUrl('https://evil.com/in/jane')).toBeNull()
    expect(normaliseLinkedInUrl('https://www.linkedin.com/pub/dir/jane')).toBeNull()
  })

  it('builds a people search link', () => {
    expect(linkedInSearchUrl('Jane Smith', 'Acme')).toBe('https://www.linkedin.com/search/results/people/?keywords=Jane%20Smith%20Acme')
    expect(linkedInSearchUrl(null, null)).toBeNull()
  })
})
