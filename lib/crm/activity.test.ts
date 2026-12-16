import { describe, expect, it } from 'vitest'
import { bucketLabel, buildFeed, countByGroup, mdSnippet, relativeAgo, splitEntry } from './activity'
import type { MeetingNoteWithRelations } from '@/lib/db/meeting-notes'
import type { MeetingWithRelations } from '@/lib/db/meetings'
import type { EmailThread, Touchpoint } from '@/lib/types'

const now = new Date('2026-12-12T12:00:00Z')

describe('buildFeed', () => {
  it('merges sources newest first and groups them', () => {
    const feed = buildFeed({
      touchpoints: [{ id: 't1', type: 'call', subject: 'Call', occurred_at: '2026-12-10T10:00:00Z' } as Touchpoint],
      emailThreads: [{ gmail_thread_id: 'g1', last_at: '2026-12-11T10:00:00Z' } as EmailThread],
    })
    expect(feed.map((i) => i.id)).toEqual(['em-g1', 'tp-t1'])
    expect(countByGroup(feed)).toMatchObject({ calls: 1, emails: 1, notes: 0 })
  })

  it('hides a Gemini note when the same Google Meet is already a meeting', () => {
    const feed = buildFeed({
      meetings: [{ id: 'm1', source: 'google_meet', summary_md: '## Summary\nAgreed', meeting_date: '2026-12-10T10:00:00Z', created_at: '2026-12-10T10:00:00Z' } as MeetingWithRelations],
      meetingNotes: [
        { id: 'n1', occurred_at: '2026-12-10T10:20:00Z' } as MeetingNoteWithRelations,
        { id: 'n2', occurred_at: '2026-12-01T10:00:00Z' } as MeetingNoteWithRelations,
      ],
    })
    expect(feed.map((i) => i.id)).toEqual(['mtg-m1', 'mn-n2'])
  })

  it('keeps the Gemini note while the Meet is still waiting on its notes', () => {
    const feed = buildFeed({
      meetings: [{ id: 'm1', source: 'google_meet', summary_md: null, meeting_date: '2026-12-10T10:00:00Z', created_at: '2026-12-10T10:00:00Z' } as MeetingWithRelations],
      meetingNotes: [{ id: 'n1', occurred_at: '2026-12-10T10:20:00Z' } as MeetingNoteWithRelations],
    })
    expect(feed.map((i) => i.id)).toEqual(['mn-n1', 'mtg-m1'])
  })
})

describe('helpers', () => {
  it('splits a log entry into headline and body', () => {
    expect(splitEntry('Agreed trial\nStarts in January')).toEqual({ subject: 'Agreed trial', body: 'Starts in January' })
    expect(splitEntry('Short note')).toEqual({ subject: 'Short note', body: '' })
    const long = splitEntry('word '.repeat(40))
    expect(long.subject.endsWith('…')).toBe(true)
    expect(long.body.length).toBeGreaterThan(100)
  })

  it('turns markdown into a plain snippet without headings', () => {
    expect(mdSnippet('## Summary\n- Wants a trial\n- Needs [POS](https://x.test)')).toBe('Wants a trial. Needs POS.')
  })

  it('labels dates relative to now', () => {
    expect(bucketLabel('2026-12-12T08:00:00Z', now)).toBe('Today')
    expect(bucketLabel('2026-12-11T08:00:00Z', now)).toBe('Yesterday')
    expect(bucketLabel('2026-11-02T08:00:00Z', now)).toBe('November 2026')
    expect(relativeAgo('2026-12-09T08:00:00Z', now)).toBe('3 days ago')
    expect(relativeAgo(null, now)).toBeNull()
  })
})
