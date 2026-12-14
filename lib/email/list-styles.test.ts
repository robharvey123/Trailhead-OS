import { describe, expect, it } from 'vitest'
import { inlineListStyles } from './list-styles'
import { composeOutboundEmail } from '@/lib/google/gmail'

describe('inlineListStyles', () => {
  it('styles lists, items and item paragraphs, leaving other paragraphs alone', () => {
    expect(inlineListStyles('<p>Hi</p><ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul><p>Bye</p>')).toBe(
      '<p>Hi</p><ul style="margin:0 0 12px 0;padding-left:24px;"><li style="margin:0 0 4px 0;"><p style="margin:0;">a</p>' +
        '<ul style="margin:4px 0 0 0;padding-left:24px;"><li style="margin:0 0 4px 0;"><p style="margin:0;">b</p></li></ul></li></ul><p>Bye</p>'
    )
  })

  it('keeps an ordered list start and existing inline styles', () => {
    expect(inlineListStyles('<ol start="3"><li><p>x</p></li></ol><ul style="color:red"><li>y</li></ul>')).toBe(
      '<ol style="margin:0 0 12px 0;padding-left:24px;" start="3"><li style="margin:0 0 4px 0;"><p style="margin:0;">x</p></li></ol>' +
        '<ul style="color:red"><li style="margin:0 0 4px 0;">y</li></ul>'
    )
  })
})

describe('composeOutboundEmail lists', () => {
  it('sends styled HTML lists and a readable plain-text version', () => {
    const { html, text } = composeOutboundEmail('<p>Plan:</p><ol><li><p>One</p></li><li><p>Two</p></li></ol><ul><li><p>Dot</p></li></ul>')
    expect(html).toContain('<ol style="margin:0 0 12px 0;padding-left:24px;">')
    expect(text).toMatch(/1\. One/)
    expect(text).toMatch(/2\. Two/)
    expect(text).toMatch(/\* Dot/)
  })
})
