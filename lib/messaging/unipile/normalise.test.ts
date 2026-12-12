import { describe, expect, it } from 'vitest'
import { countByIdentity, otherParties } from '../ingest'
import { accountStatusFromWebhook, fromApiMessage, fromWebhook, mapAccountStatus, partiesFromAttendees } from './normalise'

const SELF = '447000000001@s.whatsapp.net'
const STEVE = '447700900123@s.whatsapp.net'
const JO = '447700900456@s.whatsapp.net'

function webhook(overrides: Record<string, unknown> = {}) {
  return {
    account_id: 'acc_1',
    account_type: 'WHATSAPP',
    account_info: { type: 'WHATSAPP', feature: 'organization', user_id: SELF },
    event: 'message_received',
    chat_id: 'chat_1',
    timestamp: '2026-12-12T18:30:00.000Z',
    webhook_name: 'Trailhead OS messages',
    message_id: 'msg_1',
    message: 'Can we move Thursday to 3pm?',
    sender: { attendee_id: 'att_s', attendee_name: 'Steve', attendee_provider_id: STEVE, attendee_profile_url: null },
    attendees: [
      { attendee_id: 'att_me', attendee_name: 'Rob', attendee_provider_id: SELF },
      { attendee_id: 'att_s', attendee_name: 'Steve', attendee_provider_id: STEVE },
    ],
    attachments: [],
    ...overrides,
  }
}

describe('fromWebhook', () => {
  it('reads an inbound 1:1 message', () => {
    const m = fromWebhook(webhook())!
    expect(m.channel).toBe('whatsapp')
    expect(m.kind).toBe('new')
    expect(m.fromSelf).toBe(false)
    expect(m.isGroup).toBe(false)
    expect(m.sender.phone).toBe('+447700900123')
    expect(m.attendees.find((a) => a.isSelf)?.providerId).toBe(SELF)
    expect(otherParties(m).map((p) => p.providerId)).toEqual([STEVE])
  })

  it('spots messages Rob sent from his phone', () => {
    const m = fromWebhook(webhook({ sender: { attendee_name: 'Rob', attendee_provider_id: SELF } }))!
    expect(m.fromSelf).toBe(true)
    expect(otherParties(m).map((p) => p.providerId)).toEqual([STEVE])
    expect(countByIdentity('whatsapp', [m], otherParties(m)).get('7700900123')).toBe(1)
  })

  it('treats three or more people as a group', () => {
    const m = fromWebhook(
      webhook({ attendees: [{ attendee_provider_id: SELF }, { attendee_provider_id: STEVE, attendee_name: 'Steve' }, { attendee_provider_id: JO, attendee_name: 'Jo' }] })
    )!
    expect(m.isGroup).toBe(true)
    expect(otherParties(m)).toHaveLength(2)
    const counts = countByIdentity('whatsapp', [m], otherParties(m))
    expect(counts.get('7700900123')).toBe(1)
    expect(counts.get('7700900456')).toBeUndefined()
  })

  it('maps edits and deletes, and skips reactions and receipts', () => {
    expect(fromWebhook(webhook({ event: 'message_edited' }))!.kind).toBe('edited')
    expect(fromWebhook(webhook({ event: 'message_deleted' }))!.kind).toBe('deleted')
    expect(fromWebhook(webhook({ event: 'message_reaction' }))).toBeNull()
    expect(fromWebhook(webhook({ event: 'message_read' }))).toBeNull()
    expect(fromWebhook(null)).toBeNull()
  })

  it('keeps attachments when there is no text', () => {
    const m = fromWebhook(webhook({ message: '', attachments: [{ type: 'img', mimetype: 'image/jpeg' }] }))!
    expect(m.text).toBeNull()
    expect(m.attachments).toEqual([{ type: 'img', name: null }])
  })
})

describe('fromApiMessage', () => {
  const attendees = [
    { id: 'a1', provider_id: SELF, name: 'Rob', is_self: 1 },
    { id: 'a2', provider_id: STEVE, name: 'Steve', is_self: 0 },
  ]
  const parties = partiesFromAttendees('whatsapp', attendees, null)
  const chat = { id: 'chat_1', type: 0, name: 'Steve', provider_id: STEVE }

  it('reads history messages in the webhook shape', () => {
    const m = fromApiMessage({
      channel: 'whatsapp',
      externalAccountId: 'acc_1',
      chat,
      parties,
      attendees,
      message: { id: 'm1', sender_attendee_id: 'a2', text: 'Morning', timestamp: '2026-12-01T09:00:00Z', is_sender: 0 },
    })!
    expect(m.fromSelf).toBe(false)
    expect(m.sender.providerId).toBe(STEVE)
    expect(m.isGroup).toBe(false)
    expect(otherParties(m).map((p) => p.providerId)).toEqual([STEVE])
  })

  it('drops events and deleted messages', () => {
    const base = { channel: 'whatsapp' as const, externalAccountId: 'acc_1', chat, parties, attendees }
    expect(fromApiMessage({ ...base, message: { id: 'm2', is_event: 1 } })).toBeNull()
    expect(fromApiMessage({ ...base, message: { id: 'm3', deleted: true } })).toBeNull()
  })
})

describe('account status', () => {
  it('parses and maps the account_status webhook', () => {
    expect(accountStatusFromWebhook({ AccountStatus: { account_id: 'acc_1', account_type: 'WHATSAPP', message: 'CREDENTIALS' } })).toEqual({ externalAccountId: 'acc_1', message: 'CREDENTIALS' })
    expect(accountStatusFromWebhook({ event: 'message_received' })).toBeNull()
    expect(mapAccountStatus('CREDENTIALS').status).toBe('reconnect')
    expect(mapAccountStatus('OK').status).toBe('connected')
    expect(mapAccountStatus('DELETED').status).toBe('disconnected')
    expect(mapAccountStatus('WEIRD').status).toBe('error')
  })
})
