import { describe, expect, it } from 'vitest'
import { deriveInvoiceBillTo, invoiceRecipientEmail } from '@/lib/invoice-bill-to'
import type { Account, Contact } from '@/lib/types'

const account = (over: Partial<Account> = {}) =>
  ({ id: 'a1', name: 'Acme Ltd', status: 'active', tags: [], created_at: '', updated_at: '', ...over }) as Account
const contact = (id: string, email: string | null, over: Partial<Contact> = {}) =>
  ({ id, name: `Person ${id}`, email, account_id: 'a1', ...over }) as Contact

describe('invoiceRecipientEmail', () => {
  it('sends to the accounts contact first', () => {
    expect(
      invoiceRecipientEmail(account({ billing_email: 'billing@acme.test' }), contact('c1', 'sales@acme.test'), contact('c2', 'accounts@acme.test'))
    ).toBe('accounts@acme.test')
  })

  it('falls back to the billing email, then the invoice contact, then the general email', () => {
    expect(invoiceRecipientEmail(account({ billing_email: 'billing@acme.test' }), contact('c1', 'sales@acme.test'))).toBe('billing@acme.test')
    expect(invoiceRecipientEmail(account({ email_contact: 'hello@acme.test' }), contact('c1', 'sales@acme.test'))).toBe('sales@acme.test')
    expect(invoiceRecipientEmail(account({ email_contact: 'hello@acme.test' }), null)).toBe('hello@acme.test')
    expect(invoiceRecipientEmail(account(), null)).toBeNull()
  })

  it('skips an accounts contact with no email', () => {
    expect(invoiceRecipientEmail(account(), contact('c1', 'sales@acme.test'), contact('c2', null))).toBe('sales@acme.test')
  })
})

describe('deriveInvoiceBillTo', () => {
  it('uses the accounts contact for the bill-to email', () => {
    const billTo = deriveInvoiceBillTo(account(), contact('c1', 'sales@acme.test'), contact('c2', 'accounts@acme.test'))
    expect(billTo.bill_to_email).toBe('accounts@acme.test')
    expect(billTo.bill_to_name).toBe('Acme Ltd')
  })
})
