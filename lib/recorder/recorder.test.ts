import { describe, expect, it } from 'vitest'
import { buildTranscript, wordCount } from './transcript'
import { callLink, inPromptWindow } from './upcoming'
import { splitTitle } from './enhance'

describe('buildTranscript', () => {
  it('interleaves both sides by start time and joins runs from one side', () => {
    const text = buildTranscript([
      { stream: 'them', seq: 0, offsetMs: 0, text: 'Hello, thanks for calling.' },
      { stream: 'me', seq: 0, offsetMs: 0, text: 'Hi there.' },
      { stream: 'them', seq: 1, offsetMs: 30_000, text: 'So, about pricing.' },
      { stream: 'them', seq: 2, offsetMs: 60_000, text: 'We can do  £4 a unit.' },
      { stream: 'me', seq: 2, offsetMs: 90_500, text: 'Great.' },
      { stream: 'me', seq: 3, offsetMs: 3_725_000, text: '' },
    ])
    expect(text).toBe(
      [
        '[0:00] You: Hi there.',
        '[0:00] Them: Hello, thanks for calling. So, about pricing. We can do £4 a unit.',
        '[1:30] You: Great.',
      ].join('\n')
    )
  })

  it('writes hours once a call passes an hour', () => {
    expect(buildTranscript([{ stream: 'me', seq: 0, offsetMs: 3_725_000, text: 'Still here.' }])).toBe(
      '[1:02:05] You: Still here.'
    )
  })

  it('counts spoken words, not labels', () => {
    expect(wordCount('[0:00] You: one two\n[0:30] Them: three')).toBe(3)
    expect(wordCount('')).toBe(0)
  })
})

describe('callLink', () => {
  it('finds Meet, Zoom and Teams links in any field', () => {
    expect(callLink([null, 'Join: https://meet.google.com/abc-defg-hij'])).toEqual({ kind: 'meet', url: 'https://meet.google.com/abc-defg-hij' })
    expect(callLink(['https://us02web.zoom.us/j/123?pwd=x'])).toEqual({ kind: 'zoom', url: 'https://us02web.zoom.us/j/123?pwd=x' })
    expect(callLink(['<a href="https://teams.microsoft.com/l/meetup-join/1">'])).toEqual({ kind: 'teams', url: 'https://teams.microsoft.com/l/meetup-join/1' })
    expect(callLink(['Office, London', 'https://example.com'])).toEqual({ kind: 'none', url: null })
  })
})

describe('inPromptWindow', () => {
  const start = '2026-12-12T10:00:00Z'
  it('prompts from 3 minutes before to 15 minutes after the start', () => {
    expect(inPromptWindow(start, Date.parse('2026-12-12T09:56:00Z'))).toBe(false)
    expect(inPromptWindow(start, Date.parse('2026-12-12T09:57:30Z'))).toBe(true)
    expect(inPromptWindow(start, Date.parse('2026-12-12T10:14:00Z'))).toBe(true)
    expect(inPromptWindow(start, Date.parse('2026-12-12T10:16:00Z'))).toBe(false)
  })
})

describe('splitTitle', () => {
  it('takes a Title line off the top', () => {
    expect(splitTitle('Title: Pricing call with Acme\n\n## Summary\n- x', 'Call')).toEqual({
      title: 'Pricing call with Acme',
      markdown: '## Summary\n- x',
    })
  })
  it('keeps the fallback when there is no Title line', () => {
    expect(splitTitle('## Summary\n- x', 'Weekly sync')).toEqual({ title: 'Weekly sync', markdown: '## Summary\n- x' })
  })
})
