import type { ReactNode } from 'react'
import type { CompanySettings } from '@/lib/company-settings'
import type { InvoiceBillToFields } from '@/lib/invoice-bill-to'
import { COMPANY } from '@/lib/brand'
import { formatInvoiceDate } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import type { Invoice, InvoiceTotals } from '@/lib/types'
import { invoiceNumberLabel } from '@/lib/invoices/revision-rules'

/**
 * The invoice itself, laid out like the PDF: parties, dates, lines, totals,
 * notes. Shared by the client page and the admin invoice page so both show
 * exactly what the client receives. Pure presentation.
 */
export default function InvoiceDocument({
  invoice,
  billTo,
  companySettings,
  totals,
  amountPaid,
  balance,
  heading = false,
  children,
}: {
  invoice: Pick<Invoice, 'invoice_number' | 'revision' | 'line_items' | 'vat_rate' | 'currency' | 'issue_date' | 'due_date' | 'po_number' | 'notes' | 'vat_note'>
  billTo: InvoiceBillToFields
  companySettings: CompanySettings | null
  totals: InvoiceTotals
  amountPaid: number
  balance: number
  /** Show the "INVOICE / number" title row, as on the PDF. */
  heading?: boolean
  /** Rendered after the dates block, e.g. the pay box on the admin preview. */
  children?: ReactNode
}) {
  const currency = invoice.currency ?? 'GBP'
  const company = companySettings?.company_name ?? COMPANY.name
  const companyLines = [
    companySettings?.address_line1,
    companySettings?.address_line2,
    [companySettings?.city, companySettings?.postcode].filter(Boolean).join(' '),
    companySettings?.country,
  ].filter((l): l is string => Boolean(l && l.trim()))
  const billLines = [
    billTo.bill_to_address,
    [billTo.bill_to_city, billTo.bill_to_postcode].filter(Boolean).join(', '),
    billTo.bill_to_country,
  ].filter((l): l is string => Boolean(l && l.trim()))

  return (
    <div>
      {heading ? (
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-2xl font-bold tracking-tight text-[color:var(--text)]">Invoice</p>
            <p className="mt-1 text-sm text-[color:var(--text-2)]">{invoiceNumberLabel(invoice.invoice_number, invoice.revision)}</p>
          </div>
          <div className="text-right">
            <p className="text-sm font-semibold text-[color:var(--text)]">{company}</p>
            {companySettings?.company_email ? <p className="text-xs text-[color:var(--text-3)]">{companySettings.company_email}</p> : null}
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-x-4 gap-y-6">
        <div>
          <p className="os-label">From</p>
          <p className="mt-2 text-sm font-medium text-[color:var(--text)]">{company}</p>
          {companyLines.map((line) => (
            <p key={line} className="text-sm text-[color:var(--text-2)]">{line}</p>
          ))}
          {companySettings?.vat_registered && companySettings.vat_number ? (
            <p className="mt-1 text-xs text-[color:var(--text-3)]">VAT {companySettings.vat_number}</p>
          ) : null}
        </div>
        <div>
          <p className="os-label">Billed to</p>
          {billTo.bill_to_name ? (
            <p className="mt-2 text-sm font-medium text-[color:var(--text)]">{billTo.bill_to_name}</p>
          ) : (
            <p className="mt-2 text-sm font-medium text-[color:var(--amber-strong)]">No client set</p>
          )}
          {billLines.map((line) => (
            <p key={line} className="whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{line}</p>
          ))}
          {billTo.bill_to_vat_number ? <p className="mt-1 text-xs text-[color:var(--text-3)]">VAT {billTo.bill_to_vat_number}</p> : null}
        </div>
        <div>
          <p className="os-label">Issued</p>
          <p className="mt-2 text-sm text-[color:var(--text)]">{formatInvoiceDate(invoice.issue_date)}</p>
        </div>
        <div>
          <p className="os-label">Due</p>
          <p className="mt-2 text-sm text-[color:var(--text)]">{invoice.due_date ? formatInvoiceDate(invoice.due_date) : 'On receipt'}</p>
          {invoice.po_number ? <p className="text-xs text-[color:var(--text-3)]">PO {invoice.po_number}</p> : null}
        </div>
      </div>

      {children}

      <div className="mt-8 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left">
            <tr className="os-label">
              <th className="pb-2 font-semibold">Description</th>
              <th className="pb-2 pl-3 text-right font-semibold">Qty</th>
              <th className="hidden pb-2 pl-3 text-right font-semibold sm:table-cell">Price</th>
              <th className="pb-2 pl-3 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.line_items.map((item) => (
              <tr key={item.id} className="border-t border-[color:var(--border)] align-top">
                <td className="py-3 pr-3 text-[color:var(--text)]">{item.description}</td>
                <td className="py-3 pl-3 text-right tabular-nums text-[color:var(--text-2)]">{item.qty}</td>
                <td className="hidden whitespace-nowrap py-3 pl-3 text-right tabular-nums text-[color:var(--text-2)] sm:table-cell">{formatMoney(item.unit_price, currency)}</td>
                <td className="whitespace-nowrap py-3 pl-3 text-right tabular-nums text-[color:var(--text)]">{formatMoney(item.qty * item.unit_price, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="ml-auto mt-4 max-w-xs space-y-2 text-sm tabular-nums">
        <div className="flex justify-between gap-4">
          <dt className="text-[color:var(--text-2)]">Subtotal</dt>
          <dd className="text-[color:var(--text)]">{formatMoney(totals.subtotal, currency)}</dd>
        </div>
        {invoice.vat_rate > 0 ? (
          <div className="flex justify-between gap-4">
            <dt className="text-[color:var(--text-2)]">VAT ({invoice.vat_rate}%)</dt>
            <dd className="text-[color:var(--text)]">{formatMoney(totals.vat_amount, currency)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 border-t border-[color:var(--border)] pt-2 font-semibold">
          <dt className="text-[color:var(--text)]">Total</dt>
          <dd className="text-[color:var(--text)]">{formatMoney(totals.total, currency)}</dd>
        </div>
        {amountPaid > 0 ? (
          <>
            <div className="flex justify-between gap-4">
              <dt className="text-[color:var(--text-2)]">Paid</dt>
              <dd className="text-[color:var(--text)]">-{formatMoney(amountPaid, currency)}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-[color:var(--border)] pt-2 font-semibold">
              <dt className="text-[color:var(--text)]">Balance</dt>
              <dd className="text-[color:var(--text)]">{formatMoney(balance, currency)}</dd>
            </div>
          </>
        ) : null}
      </dl>

      {invoice.vat_note ? <p className="mt-4 text-xs text-[color:var(--text-3)]">{invoice.vat_note}</p> : null}
      {invoice.notes ? (
        <div className="mt-6 border-t border-[color:var(--border)] pt-4">
          <p className="os-label">Notes</p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{invoice.notes}</p>
        </div>
      ) : null}
    </div>
  )
}
