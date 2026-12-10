import { describe, expect, it } from 'vitest'
import { quoteDeleteBlock, quoteDeleteHint } from '@/lib/quotes/remove'

describe('quoteDeleteBlock', () => {
  it('allows drafts, sent, declined and expired quotes', () => {
    for (const status of ['draft', 'review', 'sent', 'declined', 'rejected', 'expired'] as const) {
      expect(quoteDeleteBlock({ quote_number: 'QT-1', status })).toBeNull()
    }
  })

  it('refuses accepted, invoiced and invoice-linked quotes', () => {
    expect(quoteDeleteBlock({ quote_number: 'QT-1', status: 'accepted' })).toBe('Quote QT-1 is accepted and cannot be deleted.')
    expect(quoteDeleteBlock({ quote_number: 'QT-2', status: 'converted' })).toBe('Quote QT-2 is converted and cannot be deleted.')
    expect(quoteDeleteBlock({ quote_number: 'QT-3', status: 'sent', converted_invoice_id: 'inv' })).toBe(
      'Quote QT-3 is linked to an invoice and cannot be deleted.'
    )
  })

  it('gives a short hint for the menus', () => {
    expect(quoteDeleteHint({ quote_number: 'QT-1', status: 'sent' })).toBeNull()
    expect(quoteDeleteHint({ quote_number: 'QT-1', status: 'accepted' })).toBe('Accepted quotes can be archived, not deleted')
    expect(quoteDeleteHint({ quote_number: 'QT-1', status: 'converted' })).toBe('Invoiced quotes can be archived, not deleted')
  })
})
