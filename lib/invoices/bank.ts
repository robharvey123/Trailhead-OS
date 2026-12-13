import { remittanceDisplayFields } from '@/lib/remittance'
import type { InvoiceBundle } from '@/lib/invoices/bundle'

/**
 * The bank transfer rows for an invoice, in print order, ending with the
 * payment reference. Remittance accounts win; the legacy settings block is the
 * fallback, exactly as on the PDF. Empty when there is nothing to pay into.
 */
export function bankTransferRows(bundle: Pick<InvoiceBundle, 'invoice' | 'remittanceAccounts' | 'bankAccount' | 'companySettings' | 'bankTransfer'>): {
  rows: Array<[string, string]>
  swift: boolean
} {
  // The invoice asks for card or PayPal instead.
  if (bundle.bankTransfer === false) return { rows: [], swift: false }
  const { invoice, remittanceAccounts, bankAccount, companySettings } = bundle
  const currency = invoice.currency ?? 'GBP'
  let rows: Array<[string, string]> = []
  let swift = false
  if (remittanceAccounts.length > 0) {
    for (const a of remittanceAccounts) {
      rows = rows.concat(remittanceDisplayFields(a))
      if (a.rail === 'swift') swift = true
    }
  } else {
    const legacy =
      bankAccount ??
      (companySettings && currency === 'GBP'
        ? {
            account_name: companySettings.bank_account_name,
            sort_code: companySettings.bank_sort_code,
            account_number: companySettings.bank_account_number,
            iban: companySettings.bank_iban,
            bic: companySettings.bank_bic,
          }
        : null)
    if (legacy) {
      if (legacy.account_name) rows.push(['Account name', legacy.account_name])
      if (legacy.sort_code) rows.push(['Sort code', legacy.sort_code])
      if (legacy.account_number) rows.push(['Account number', legacy.account_number])
      if (legacy.iban) rows.push(['IBAN', legacy.iban])
      if (legacy.bic) rows.push(['BIC/SWIFT', legacy.bic])
    }
  }
  if (rows.length === 0) return { rows, swift }
  rows.push(['Reference', invoice.invoice_number])
  return { rows, swift }
}
