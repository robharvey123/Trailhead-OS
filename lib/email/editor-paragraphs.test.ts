import { describe, expect, it } from 'vitest'
import { flattenEditorParagraphs } from './editor-paragraphs'

describe('flattenEditorParagraphs', () => {
  it('zeroes paragraph margins and keeps blank lines', () => {
    expect(flattenEditorParagraphs('<p>Hi Ashish,</p><p></p><p>Thanks</p>')).toBe(
      '<p style="margin:0;">Hi Ashish,</p><p style="margin:0;"><br></p><p style="margin:0;">Thanks</p>'
    )
  })

  it('leaves list item paragraphs and styled paragraphs alone', () => {
    expect(flattenEditorParagraphs('<ul><li><p>a</p></li></ul><p style="color:red">x</p><blockquote><p>q</p></blockquote>')).toBe(
      '<ul><li><p>a</p></li></ul><p style="color:red">x</p><blockquote><p style="margin:0;">q</p></blockquote>'
    )
  })
})
