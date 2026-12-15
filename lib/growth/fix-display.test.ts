import { describe, expect, it } from 'vitest'
import { describeFix, fixKind, pageOf, parseFacts } from './fix-display'

describe('fixKind', () => {
  it('reads the kind from the title', () => {
    expect(fixKind('Lift "mvp cricket" onto page one')).toBe('page_one')
    expect(fixKind('New page for "spond"')).toBe('new_page')
    expect(fixKind('Page for "cricket club management software"')).toBe('new_page')
    expect(fixKind('Fix /join title and meta')).toBe('listing')
    expect(fixKind('Push internal links to homepage and solo page')).toBe('links')
    expect(fixKind('Push the near-wins')).toBe('other')
  })
})

describe('pageOf', () => {
  it('maps positions to Google pages', () => {
    expect(pageOf(1)).toBe(1)
    expect(pageOf(10)).toBe(1)
    expect(pageOf(11.5)).toBe(2)
    expect(pageOf(20)).toBe(2)
  })
})

describe('parseFacts', () => {
  it('pulls searches, position and difficulty from the evidence', () => {
    const r = parseFacts('90 UK searches a month; difficulty 0/100; we sit at 12.3; joblogic.com is #2.')
    expect(r.position).toBe(12.3)
    expect(r.facts.map((f) => f.label)).toEqual(['90 searches a month', 'Now #12 (page 2)', 'Easy to rank'])
  })

  it('handles big numbers, not showing yet and hard terms', () => {
    const r = parseFacts('12,100 UK searches a month; difficulty 90/100; we do not show for it yet; pitchero.com is #1.')
    expect(r.notShowing).toBe(true)
    expect(r.facts.map((f) => f.label)).toEqual(['12,100 searches a month', 'Not in Google yet', 'Hard to rank'])
    expect(r.facts[2].tone).toBe('warn')
  })

  it('returns nothing for free text or no evidence', () => {
    expect(parseFacts('Homepage slid 4.2 to 8.0, clicks 3 to 1').facts).toEqual([])
    expect(parseFacts(null).facts).toEqual([])
  })
})

describe('describeFix', () => {
  it('gives a plain impact line per kind', () => {
    const d = describeFix({ title: 'Lift "bespoke crm" onto page one', evidence: 'we sit at 15.6.' })
    expect(d.kindLabel).toBe('Push to page one')
    expect(d.impact).toMatch(/just off page one/)
    expect(describeFix({ title: 'New page for "spond"', evidence: null }).impact).toMatch(/No page answers/)
  })
})
