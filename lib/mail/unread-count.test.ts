import { describe, expect, it } from 'vitest'
import { countUnreadInboxThreads, isUnreadInboxThread } from './unread-count'

const row = (id: string, labels: string[], is_unread = labels.includes('UNREAD')) => ({ gmail_thread_id: id, is_unread, labels })

describe('countUnreadInboxThreads', () => {
  it('counts an unread thread in the inbox once', () => {
    expect(countUnreadInboxThreads([row('a', ['UNREAD', 'INBOX']), row('a', ['UNREAD', 'INBOX'])])).toBe(1)
  })

  it('ignores a trashed unread message (the Stripe row of 13 Dec)', () => {
    expect(countUnreadInboxThreads([row('s', ['UNREAD', 'IMPORTANT', 'TRASH', 'CATEGORY_UPDATES'])])).toBe(0)
  })

  it('still counts a thread when only an older message was trashed (paypal-sync alerts, 13 Dec)', () => {
    const rows = [
      row('p', ['IMPORTANT', 'TRASH']),
      row('p', ['IMPORTANT', 'INBOX']),
      row('p', ['UNREAD', 'IMPORTANT', 'INBOX']),
    ]
    expect(countUnreadInboxThreads(rows)).toBe(1)
  })

  it('ignores a thread whose only unread message is the trashed one', () => {
    expect(countUnreadInboxThreads([row('t', ['UNREAD', 'TRASH']), row('t', ['INBOX'])])).toBe(0)
  })

  it('counts a thread whose INBOX label sits on a read reply', () => {
    expect(countUnreadInboxThreads([row('r', ['UNREAD']), row('r', ['INBOX'])])).toBe(1)
  })

  it('ignores archived unread mail', () => {
    expect(countUnreadInboxThreads([row('x', ['UNREAD'])])).toBe(0)
  })
})

describe('isUnreadInboxThread', () => {
  it('matches the Inbox header rule', () => {
    expect(isUnreadInboxThread({ is_unread: true, in_inbox: true, in_trash: false })).toBe(true)
    expect(isUnreadInboxThread({ is_unread: true, in_inbox: true, in_trash: true })).toBe(false)
    expect(isUnreadInboxThread({ is_unread: false, in_inbox: true })).toBe(false)
  })
})
