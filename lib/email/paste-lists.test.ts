import { describe, expect, it } from 'vitest'
import { matchListMarker, plainTextToListHtml, plainTextToParagraphsHtml } from './paste-lists'

describe('plainTextToListHtml', () => {
  it('turns dash, star and bullet lines into one bulleted list', () => {
    expect(plainTextToListHtml('Intro\n- one\n* two\n• three\nOutro')).toBe(
      '<p>Intro</p><ul><li><p>one</p></li><li><p>two</p></li><li><p>three</p></li></ul><p>Outro</p>'
    )
  })

  it('builds numbered lists, keeps the start number and nests by indent', () => {
    expect(plainTextToListHtml('3. three\n4) four\n   - sub a\n   - sub b\n5. five')).toBe(
      '<ol start="3"><li><p>three</p></li><li><p>four</p><ul><li><p>sub a</p></li><li><p>sub b</p></li></ul></li><li><p>five</p></li></ol>'
    )
  })

  it('handles Markdown from ChatGPT/Claude copy buttons: loose lists and bold', () => {
    expect(plainTextToListHtml("Plan:\n\n1. **Audit** setup\n\n2. Ship\n\nThanks")).toBe(
      '<p>Plan:</p><p></p><ol><li><p><strong>Audit</strong> setup</p></li><li><p>Ship</p></li></ol><p></p><p>Thanks</p>'
    )
  })

  it('switching between bullets and numbers starts a new list', () => {
    expect(plainTextToListHtml('- a\n- b\n1. c\n2. d')).toBe(
      '<ul><li><p>a</p></li><li><p>b</p></li></ul><ol><li><p>c</p></li><li><p>d</p></li></ol>'
    )
  })

  it('escapes HTML and folds indented continuation lines into the item', () => {
    expect(plainTextToListHtml('- a <b>\n  more\n- c & d')).toBe(
      '<ul><li><p>a &lt;b&gt;<br>more</p></li><li><p>c &amp; d</p></li></ul>'
    )
  })

  it('leaves ordinary text alone (null = default paste)', () => {
    expect(plainTextToListHtml('Hello\nWorld')).toBeNull()
    expect(plainTextToListHtml('1. just one numbered line')).toBeNull()
    expect(plainTextToListHtml('---\n-not a bullet\n2026 was good')).toBeNull()
  })
})

describe('matchListMarker', () => {
  it('needs a space and text after the marker', () => {
    expect(matchListMarker('- x')).toMatchObject({ ordered: false })
    expect(matchListMarker('12. x')).toMatchObject({ ordered: true, start: 12 })
    expect(matchListMarker('-x')).toBeNull()
    expect(matchListMarker('1.5 litres')).toBeNull()
    expect(matchListMarker('- ')).toBeNull()
  })
})

import { unwrapWholePasteList } from './paste-lists'

type N = { type: { name: string }; childCount: number; child(i: number): N; content: N }
function node(name: string, children: N[] = []): N {
  const n = { type: { name }, childCount: children.length, child: (i: number) => children[i] } as N
  n.content = n
  return n
}
const frag = (...children: N[]) => node('fragment', children)
const p = (...kids: N[]) => node('paragraph', kids)
const text = () => node('text')
const br = () => node('hardBreak')

describe('unwrapWholePasteList', () => {
  it('unwraps a whole email pasted as one list item of paragraphs', () => {
    const item = node('listItem', [p(text()), p(text()), p(text())])
    expect(unwrapWholePasteList(frag(node('orderedList', [item])))).toBe(item.content)
  })

  it('unwraps one item holding a paragraph broken into several lines', () => {
    const item = node('listItem', [p(text(), br(), br(), text(), br(), text())])
    expect(unwrapWholePasteList(frag(node('bulletList', [item])))).toBe(item.content)
  })

  it('keeps real lists: several items, a nested list, or a short single item', () => {
    expect(unwrapWholePasteList(frag(node('orderedList', [node('listItem', [p(text())]), node('listItem', [p(text())])])))).toBeNull()
    expect(unwrapWholePasteList(frag(node('bulletList', [node('listItem', [p(text()), node('bulletList', [node('listItem', [p(text())])])])])))).toBeNull()
    expect(unwrapWholePasteList(frag(node('bulletList', [node('listItem', [p(text(), br(), text())])])))).toBeNull()
    expect(unwrapWholePasteList(frag(p(text()), node('orderedList', [node('listItem', [p(text()), p(text())])])))).toBeNull()
  })
})

describe('plainTextToParagraphsHtml', () => {
  it('one paragraph per line, blank lines kept, ends trimmed', () => {
    expect(plainTextToParagraphsHtml('\nHi Ashish,\n\nThanks <3\nRob\n\n')).toBe(
      '<p>Hi Ashish,</p><p></p><p>Thanks &lt;3</p><p>Rob</p>'
    )
  })

  it('single lines paste inline as normal', () => {
    expect(plainTextToParagraphsHtml('just this')).toBeNull()
  })
})
