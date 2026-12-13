import { describe, expect, it } from 'vitest'
import { canonicalContractText, contractDate, mergeTerms, money, renderContract } from './render'
import { cleanSignaturePath, strokesToPath } from './signature'
import { DEFAULT_TEMPLATES, defaultTemplate } from './templates'
import type { ContractRenderInput } from './types'

function input(slug: string): ContractRenderInput {
  const template = defaultTemplate(slug)
  if (!template) throw new Error(`missing ${slug}`)
  return {
    template,
    provider: { legal_name: 'Trailhead Holdings Ltd', company_number: '16910286', address: 'Brentwood, Essex', email: 'rob@trailheadholdings.uk', signatory_name: 'Rob Harvey', signatory_role: 'Director' },
    client: { legal_name: 'Add Shutters Ltd', company_number: null, address: '1 High Street', email: 'client@example.com', signatory_name: null, signatory_role: null },
    reference: 'QT-0008',
    services: [
      { title: 'SEO retainer', detail: 'Monthly SEO', qty: 1, unit_price: 75, monthly: true },
      { title: 'Setup', detail: null, qty: 1, unit_price: 1250, monthly: false },
    ],
    vat_rate: 0,
    payment_terms: null,
    terms: mergeTerms(template.defaults, { start_date: '2027-01-05', initial_term_months: 6 }),
  }
}

describe('contract render', () => {
  it('formats money and dates without Intl', () => {
    expect(money(1250)).toBe('£1,250.00')
    expect(money(-3.5)).toBe('-£3.50')
    expect(contractDate('2027-01-05')).toBe('5 January 2027')
  })

  it('renders every default template with no unfilled placeholders and no dashes', () => {
    for (const t of DEFAULT_TEMPLATES) {
      const doc = renderContract(input(t.slug))
      const text = canonicalContractText(doc)
      expect(text).not.toMatch(/\{\{/)
      expect(text).not.toMatch(/[–—]/)
      expect(doc.missing).toEqual([])
    }
  })

  it('is deterministic and changes when the deal changes', () => {
    const a = canonicalContractText(renderContract(input('seo-retainer')))
    const b = canonicalContractText(renderContract(input('seo-retainer')))
    expect(a).toBe(b)
    const changed = input('seo-retainer')
    changed.services[0].unit_price = 80
    expect(canonicalContractText(renderContract(changed))).not.toBe(a)
  })

  it('puts the fees in the text', () => {
    const text = canonicalContractText(renderContract(input('seo-retainer')))
    expect(text).toContain('£75.00')
    expect(text).toContain('£1,250.00')
    expect(text).toContain('Trailhead Holdings Ltd')
  })
})

describe('signature path', () => {
  it('round trips strokes and rejects junk', () => {
    const path = strokesToPath([[{ x: 10, y: 10 }, { x: 50, y: 60 }, { x: 90, y: 20 }], [{ x: 100, y: 100 }, { x: 140, y: 120 }, { x: 200, y: 90 }]])
    expect(cleanSignaturePath(path)).toBe(path)
    expect(cleanSignaturePath('<script>')).toBeNull()
    expect(cleanSignaturePath('M1 1')).toBeNull()
  })
})
