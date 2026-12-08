import { describe, expect, it } from 'vitest'
import { candidateWindow, decideMatch, nameSimilarity, scoreCandidate, vatRateFromAmounts, type MatchCandidateLine } from './match'
import { normaliseExtraction, jsonBlock, canRead } from './extract'
import { pickAttachments, receiptsAddress, receiptsQuery } from './email'

function line(over: Partial<MatchCandidateLine> = {}): MatchCandidateLine {
  return {
    id: 'l1',
    amount: 42.5,
    currency: 'GBP',
    bill_amount: null,
    bill_currency: null,
    merchant_name: 'Shell Brentwood',
    description: null,
    reference: null,
    occurred_at: '2026-12-03T10:15:00Z',
    completed_at: '2026-12-04T09:00:00Z',
    has_receipt: false,
    ...over,
  }
}

const receipt = { supplier: 'Shell', receipt_date: '2026-12-03', total: 42.5, currency: 'GBP' }

describe('scoreCandidate', () => {
  it('scores same amount, same day and merchant highly', () => {
    const s = scoreCandidate(receipt, line())
    expect(s?.score).toBeGreaterThanOrEqual(95)
  })
  it('rejects a different amount', () => {
    expect(scoreCandidate(receipt, line({ amount: 40 }))).toBeNull()
  })
  it('rejects lines outside the date window', () => {
    expect(scoreCandidate(receipt, line({ occurred_at: '2026-12-20T10:00:00Z' }))).toBeNull()
    expect(scoreCandidate(receipt, line({ occurred_at: '2026-11-28T10:00:00Z' }))).toBeNull()
  })
  it('matches a foreign receipt on the bill amount', () => {
    const s = scoreCandidate({ supplier: 'Hotel Adler', receipt_date: '2026-12-03', total: 120, currency: 'EUR' }, line({ amount: 104.31, bill_amount: 120, bill_currency: 'EUR', merchant_name: 'HOTEL ADLER MUNICH' }))
    expect(s?.score).toBeGreaterThanOrEqual(80)
  })
  it('never auto-attaches a tipped amount', () => {
    const s = scoreCandidate({ ...receipt, supplier: 'Shell' }, line({ amount: 46 }))
    expect(s).not.toBeNull()
    expect(s!.score).toBeLessThan(80)
  })
})

describe('decideMatch', () => {
  it('auto-matches a clear winner', () => {
    expect(decideMatch(receipt, [line(), line({ id: 'l2', amount: 9.99 })]).kind).toBe('auto')
  })
  it('only suggests when two lines are equally likely', () => {
    const d = decideMatch({ ...receipt, supplier: null }, [line({ merchant_name: 'A' }), line({ id: 'l2', merchant_name: 'B' })])
    expect(d.kind).toBe('suggested')
    expect(d.candidates).toHaveLength(2)
  })
  it('does not attach over an existing receipt', () => {
    expect(decideMatch(receipt, [line({ has_receipt: true })]).kind).not.toBe('auto')
  })
  it('suggests a same-amount line a few days later with an unrelated name', () => {
    const d = decideMatch(receipt, [line({ merchant_name: 'SQ *KIOSK', occurred_at: '2026-12-06T08:00:00Z' })])
    expect(d.kind).toBe('suggested')
  })
  it('returns none with no candidates', () => {
    expect(decideMatch(receipt, []).kind).toBe('none')
  })
})

describe('nameSimilarity', () => {
  it('ignores company suffixes and punctuation', () => {
    expect(nameSimilarity('Amazon UK Services Ltd', { merchant_name: 'AMZNMKTPLACE amazon.co.uk', description: null, reference: null })).toBeGreaterThan(0.4)
  })
  it('handles initials', () => {
    expect(nameSimilarity('Amazon Web Services', { merchant_name: 'AWS EMEA', description: null, reference: null })).toBeGreaterThan(0)
  })
  it('is zero for unrelated names', () => {
    expect(nameSimilarity('Premier Inn', { merchant_name: 'Trainline', description: null, reference: null })).toBe(0)
  })
})

describe('helpers', () => {
  it('snaps the VAT rate', () => {
    expect(vatRateFromAmounts(120, 20)).toBe(20)
    expect(vatRateFromAmounts(10.5, 0.5)).toBe(5)
    expect(vatRateFromAmounts(10, 0)).toBe(0)
    expect(vatRateFromAmounts(10, null)).toBeNull()
  })
  it('builds the candidate window', () => {
    expect(candidateWindow('2026-12-03', '2026-12-08')).toEqual({ from: '2026-11-30', to: '2026-12-14' })
  })
  it('normalises the model output', () => {
    const out = normaliseExtraction(
      { supplier: ' Shell ', receipt_date: '2026-12-03', total: '£42.50', currency: 'gbp', vat_amount: 7.08, vat_rate_percent: 20, account_code: '6000', confidence: 'high' },
      ['6000', '6900']
    )
    expect(out).toMatchObject({ supplier: 'Shell', total: 42.5, currency: 'GBP', vat_amount: 7.08, account_code: '6000', is_receipt: true })
    expect(normaliseExtraction({ account_code: '9999', receipt_date: '03/12/2026', total: -1 }, ['6000'])).toMatchObject({ account_code: null, receipt_date: null, total: null, confidence: 'low' })
  })
  it('finds JSON in fenced replies', () => {
    expect(JSON.parse(jsonBlock('Here:\n```json\n{"a":1}\n```'))).toEqual({ a: 1 })
  })
  it('knows what Claude can read', () => {
    expect(canRead('image/jpeg', 1000).ok).toBe(true)
    expect(canRead('image/heic', 1000).ok).toBe(false)
    expect(canRead('image/png', 6 * 1024 * 1024).ok).toBe(false)
  })
})

describe('email', () => {
  it('derives the plus address', () => {
    expect(receiptsAddress('Rob@Example.co.uk')).toBe('rob+receipts@example.co.uk')
    expect(receiptsAddress('rob+x@example.com')).toBe('rob+receipts@example.com')
    expect(receiptsAddress(null)).toBeNull()
  })
  it('searches the address and the label', () => {
    expect(receiptsQuery('a+receipts@b.com')).toContain('label:receipts')
    expect(receiptsQuery('a+receipts@b.com')).toContain('to:a+receipts@b.com')
  })
  it('keeps PDFs and photos, drops logos', () => {
    const kept = pickAttachments([
      { filename: 'invoice.pdf', mime_type: 'application/pdf', attachment_id: 'a', size_bytes: 50000 },
      { filename: 'logo.png', mime_type: 'image/png', attachment_id: 'b', size_bytes: 3000 },
      { filename: 'IMG_1.jpg', mime_type: 'image/jpeg', attachment_id: 'c', size_bytes: 900000 },
      { filename: 'terms.docx', mime_type: 'application/msword', attachment_id: 'd', size_bytes: 9000 },
    ])
    expect(kept.map((k) => k.attachment_id)).toEqual(['a', 'c'])
  })
})
