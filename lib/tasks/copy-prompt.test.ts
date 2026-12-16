import { describe, expect, it } from 'vitest'
import { extractPrompt } from './copy-prompt'

describe('extractPrompt', () => {
  it('returns text after the first --- line', () => {
    const d = 'Strategy doc: https://x\nCopy below.\n---\n# Prompt\n\n## Goal\nDo it.\n\n---\nmore'
    expect(extractPrompt(d)).toEqual({ text: '# Prompt\n\n## Goal\nDo it.\n\n---\nmore', hasSeparator: true })
  })

  it('returns the whole description without a separator', () => {
    expect(extractPrompt('  Just a note.  ')).toEqual({ text: 'Just a note.', hasSeparator: false })
  })

  it('ignores --- inside a line and table rows', () => {
    const d = 'note\n|---|---|\n| a | b |'
    expect(extractPrompt(d)).toEqual({ text: d, hasSeparator: false })
  })

  it('handles CRLF and surrounding spaces on the separator', () => {
    expect(extractPrompt('note\r\n  ---  \r\nprompt')).toEqual({ text: 'prompt', hasSeparator: true })
  })

  it('falls back to the whole text when nothing follows the separator', () => {
    expect(extractPrompt('note\n---\n  ')).toEqual({ text: 'note\n---', hasSeparator: false })
  })

  it('handles empty input', () => {
    expect(extractPrompt(null)).toEqual({ text: '', hasSeparator: false })
  })
})
