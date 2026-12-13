import { describe, expect, it } from 'vitest'
import { countUnreadInboxThreads, isUnreadInboxThread } from './unread-count'

describe('countUnreadInboxThreads', () => {
  it('counts an unread thread in the inbox once', () => {
    const rows = [
      { gmail_thread_id: 'a', labels: ['UNREAD', 'INBOX'] },
      { gmail_thread_id: 'a', labels: ['UNREAD', 'INBOX'] },
    ]
    expect(countUnreadInboxThreads(new Set(['a']), rows)).toBe(1)
  })

  it('ignores a trashed unread message (the Stripe row of 13 Dec)', () => {
    const rows = [{ gmail_thread_id: 's', labels: ['UNREAD', 'IMPORTANT', 'TRASH', 'CATEGORY_UPDATES'] }]
    expect(countUnreadInboxThreads(new Set(['s']), rows)).toBe(0)
  })

  it('ignores a thread where one message is in the inbox and another in trash', () => {
    const rows = [
      { gmail_thread_id: 't', labels: ['UNREAD', 'INBOX'] },
      { gmail_thread_id: 't', labels: ['TRASH'] },
    ]
    expect(countUnreadInboxThreads(new Set(['t']), rows)).toBe(0)
  })

  it('counts a thread whose INBOX label sits on a read reply', () => {
    const rows = [
      { gmail_thread_id: 'r', labels: ['UNREAD'] },
      { gmail_thread_id: 'r', labels: ['INBOX'] },
    ]
    expect(countUnreadInboxThreads(new Set(['r']), rows)).toBe(1)
  })

  it('ignores archived unread mail', () => {
    expect(countUnreadInboxThreads(new Set(['x']), [{ gmail_thread_id: 'x', labels: ['UNREAD'] }])).toBe(0)
  })
})

describe('isUnreadInboxThread', () => {
  it('matches the Inbox header rule', () => {
    expect(isUnreadInboxThread({ is_unread: true, in_inbox: true, in_trash: false })).toBe(true)
    expect(isUnreadInboxThread({ is_unread: true, in_inbox: true, in_trash: true })).toBe(false)
    expect(isUnreadInboxThread({ is_unread: false, in_inbox: true })).toBe(false)
  })
})
