import { describe, expect, it } from 'vitest'
import { linkedinKey, partyLinkedinKeys, profileUrlFor } from './keys'
import { fromLinkedIn, isInboxConversation, memberIdOf, parseMe, type LiConversation, type LiMessage } from './normalise'

const ME = { memberId: 'ACoAAAROB', name: 'Rob Harvey', handle: 'rob-harvey-a80977165' }
const JANE = 'ACoAABJANE'
const CONV = `urn:li:msg_conversation:(urn:li:fsd_profile:${ME.memberId},2-abc123==)`

const participant = (id: string, first: string, last: string, headline = '') => ({
  entityUrn: `urn:li:msg_messagingParticipant:urn:li:fsd_profile:${id}`,
  participantType: {
    member: { profileUrl: `https://www.linkedin.com/in/${id}`, firstName: { text: first }, lastName: { text: last }, headline: { text: headline } },
  },
})

const conv: LiConversation = {
  entityUrn: CONV,
  groupChat: false,
  lastActivityAt: 1797240000000,
  categories: ['INBOX', 'PRIMARY_INBOX'],
  conversationParticipants: [participant(ME.memberId, 'Rob', 'Harvey'), participant(JANE, 'Jane', 'Smith', 'Buyer at Acme')],
}

const msg = (id: string, from: string, text: string, at: number, extra: Partial<LiMessage> = {}): LiMessage => ({
  entityUrn: `urn:li:msg_message:(urn:li:fsd_profile:${ME.memberId},2-${id})`,
  body: { text },
  deliveredAt: at,
  sender: participant(from, from === JANE ? 'Jane' : 'Rob', from === JANE ? 'Smith' : 'Harvey'),
  messageBodyRenderFormat: 'DEFAULT',
  ...extra,
})

describe('linkedin keys', () => {
  it('takes the slug after /in/, lower case', () => {
    expect(linkedinKey('https://www.linkedin.com/in/Jane-Smith-123/?trk=x')).toBe('jane-smith-123')
    expect(linkedinKey('linkedin.com/in/jane%C3%A9')).toBe('janeé')
    expect(linkedinKey('https://www.linkedin.com/company/acme')).toBeNull()
    expect(linkedinKey(null)).toBeNull()
  })

  it('offers vanity name and member id for matching', () => {
    expect(partyLinkedinKeys({ handle: 'Jane-Smith', providerId: JANE, profileUrl: `https://www.linkedin.com/in/${JANE}` })).toEqual(['jane-smith', JANE.toLowerCase()])
  })

  it('prefers the vanity URL for the contact record', () => {
    expect(profileUrlFor({ handle: 'jane-smith', providerId: JANE, profileUrl: null })).toBe('https://www.linkedin.com/in/jane-smith')
    expect(profileUrlFor({ handle: null, providerId: JANE, profileUrl: `https://www.linkedin.com/in/${JANE}?x=1` })).toBe(`https://www.linkedin.com/in/${JANE}`)
  })
})

describe('parseMe and urns', () => {
  it('reads our member id from /me', () => {
    expect(parseMe({ miniProfile: { dashEntityUrn: `urn:li:fsd_profile:${ME.memberId}`, firstName: 'Rob', lastName: 'Harvey', publicIdentifier: ME.handle } })).toEqual(ME)
    expect(parseMe({})).toBeNull()
  })

  it('finds the member id inside participant and conversation urns', () => {
    expect(memberIdOf(`urn:li:msg_messagingParticipant:urn:li:fsd_profile:${JANE}`)).toBe(JANE)
    expect(memberIdOf(CONV)).toBe(ME.memberId)
  })
})

describe('fromLinkedIn', () => {
  it('turns a 1:1 chat into inbound messages, oldest first, with sent and received', () => {
    const out = fromLinkedIn(conv, [msg('b', ME.memberId, 'Thanks Jane', 2000), msg('a', JANE, 'Hi Rob', 1000)], ME, { [JANE]: 'jane-smith' })
    expect(out.map((m) => [m.text, m.fromSelf, m.kind])).toEqual([
      ['Hi Rob', false, 'new'],
      ['Thanks Jane', true, 'new'],
    ])
    expect(out[0].isGroup).toBe(false)
    expect(out[0].chatId).toBe(CONV)
    expect(out[0].channel).toBe('linkedin')
    expect(out[0].sender).toMatchObject({ providerId: JANE, name: 'Jane Smith', handle: 'jane-smith', headline: 'Buyer at Acme' })
  })

  it('skips system notices and empty messages, maps recalls and edits', () => {
    const out = fromLinkedIn(
      conv,
      [
        msg('s', JANE, 'Jane accepted your invitation', 1000, { messageBodyRenderFormat: 'SYSTEM' }),
        msg('e', JANE, '', 1500),
        msg('r', JANE, '', 2000, { messageBodyRenderFormat: 'RECALLED' }),
        msg('d', JANE, 'Fixed typo', 3000, { messageBodyRenderFormat: 'EDITED' }),
        msg('f', JANE, '', 4000, { renderContent: [{ file: { name: 'deck.pdf' } }] }),
      ],
      ME
    )
    expect(out.map((m) => [m.kind, m.text, m.attachments.map((a) => a.name ?? a.type)])).toEqual([
      ['deleted', null, []],
      ['new', 'Fixed typo', []],
      ['edited', 'Fixed typo', []],
      ['new', null, ['deck.pdf']],
    ])
  })

  it('treats more than one other person as a group', () => {
    const group = { ...conv, groupChat: false, conversationParticipants: [...(conv.conversationParticipants ?? []), participant('ACoAABOB', 'Bob', 'Jones')] }
    expect(fromLinkedIn(group, [msg('a', JANE, 'Hello all', 1000)], ME)[0].isGroup).toBe(true)
  })

  it('keeps InMail subjects with the body', () => {
    expect(fromLinkedIn(conv, [msg('a', JANE, 'Body text', 1000, { subject: 'Partnership' })], ME)[0].text).toBe('Partnership\n\nBody text')
  })
})

describe('isInboxConversation', () => {
  it('drops spam, keeps inbox', () => {
    expect(isInboxConversation({ categories: ['INBOX'] })).toBe(true)
    expect(isInboxConversation({ categories: ['INBOX', 'SPAM'] })).toBe(false)
    expect(isInboxConversation({ categories: ['ARCHIVE'] })).toBe(false)
  })
})
