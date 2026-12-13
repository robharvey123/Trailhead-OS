import type { ReactNode } from 'react'
import type { CompanySettings } from '@/lib/company-settings'
import { COMPANY } from '@/lib/brand'
import { formatInvoiceDate } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import { noteLines } from '@/lib/quotes/format'
import { priceShape } from '@/lib/quotes/price-shape'
import { selectionTotals } from '@/lib/quotes/selection'
import type { PublicQuoteItem } from '@/lib/types'

export interface QuoteDocumentData {
  number: string
  title: string
  summary: string | null
  issueDate: string
  validUntil: string | null
  timeline: string | null
  preparedFor: { name: string | null; contact: string | null }
  items: PublicQuoteItem[]
  /** Optional items switched on. Required and included items always count. */
  selectedIds: string[]
  vatRate: number
  paymentTerms: string | null
  notes: string | null
}

/**
 * The quote laid out like the invoice document and the PDF: parties, dates,
 * lines, totals, terms. Used by the quote page and the form's live preview so
 * both show what the client receives. Pure presentation.
 */
export default function QuoteDocument({
  quote,
  companySettings,
  heading = false,
  children,
}: {
  quote: QuoteDocumentData
  companySettings: CompanySettings | null
  heading?: boolean
  /** Rendered after the dates block, e.g. the client page box on the admin preview. */
  children?: ReactNode
}) {
  const currency = 'GBP'
  const company = companySettings?.company_name ?? COMPANY.name
  const companyLines = [
    companySettings?.address_line1,
    companySettings?.address_line2,
    [companySettings?.city, companySettings?.postcode].filter(Boolean).join(' '),
    companySettings?.country,
  ].filter((l): l is string => Boolean(l && l.trim()))
  const totals = selectionTotals(quote.items, quote.selectedIds, quote.vatRate)
  const shape = priceShape(totals.total, totals.monthly.total)
  const counted = new Set(totals.counted_ids)
  const optionalOff = quote.items.filter((i) => i.optional && !counted.has(i.id))
  const notes = noteLines(quote.notes)

  return (
    <div>
      {heading ? (
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-2xl font-bold tracking-tight text-[color:var(--text)]">Quote</p>
            <p className="mt-1 text-sm text-[color:var(--text-2)]">{quote.number}</p>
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
          <p className="os-label">Prepared for</p>
          {quote.preparedFor.name ? (
            <p className="mt-2 text-sm font-medium text-[color:var(--text)]">{quote.preparedFor.name}</p>
          ) : (
            <p className="mt-2 text-sm font-medium text-[color:var(--amber-strong)]">No client set</p>
          )}
          {quote.preparedFor.contact ? <p className="text-sm text-[color:var(--text-2)]">{quote.preparedFor.contact}</p> : null}
        </div>
        <div>
          <p className="os-label">Issued</p>
          <p className="mt-2 text-sm text-[color:var(--text)]">{formatInvoiceDate(quote.issueDate)}</p>
        </div>
        <div>
          <p className="os-label">Valid until</p>
          <p className="mt-2 text-sm text-[color:var(--text)]">{quote.validUntil ? formatInvoiceDate(quote.validUntil) : 'Not set'}</p>
          {quote.timeline ? <p className="text-xs text-[color:var(--text-3)]">Timeline {quote.timeline}</p> : null}
        </div>
      </div>

      {children}

      <div className="mt-8">
        <p className="text-lg font-semibold tracking-tight text-[color:var(--text)]">{quote.title || 'Untitled quote'}</p>
        {quote.summary ? <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[color:var(--text-2)]">{quote.summary}</p> : null}
      </div>

      <div className="mt-6 overflow-x-auto">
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
            {quote.items.length === 0 ? (
              <tr className="border-t border-[color:var(--border)]">
                <td colSpan={4} className="py-4 text-center text-[color:var(--text-3)]">No lines yet.</td>
              </tr>
            ) : null}
            {quote.items.map((item) => {
              const on = counted.has(item.id)
              return (
                <tr key={item.id} className={`border-t border-[color:var(--border)] align-top ${on ? '' : 'opacity-55'}`}>
                  <td className="py-3 pr-3">
                    <span className="text-[color:var(--text)]">{item.title || 'Untitled line'}</span>
                    {item.optional ? (
                      <span className="ml-2 inline-flex rounded-pill bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[color:var(--text-2)]">
                        {on ? 'Optional' : 'Optional, off'}
                      </span>
                    ) : null}
                    {item.detail ? <span className="mt-0.5 block text-xs leading-relaxed text-[color:var(--text-3)]">{item.detail}</span> : null}
                    {item.duration ? <span className="mt-0.5 block text-[11px] uppercase tracking-wide text-[color:var(--text-3)]">{item.duration}</span> : null}
                  </td>
                  <td className="py-3 pl-3 text-right tabular-nums text-[color:var(--text-2)]">{item.qty}</td>
                  <td className="hidden whitespace-nowrap py-3 pl-3 text-right tabular-nums text-[color:var(--text-2)] sm:table-cell">
                    {item.included ? '' : formatMoney(item.unit_price, currency)}
                  </td>
                  <td className="whitespace-nowrap py-3 pl-3 text-right tabular-nums text-[color:var(--text)]">
                    {item.included ? 'Included' : formatMoney(item.line_total, currency)}
                    {!item.included && item.monthly ? <span className="block text-[11px] text-[color:var(--text-3)]">a month</span> : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <dl className="ml-auto mt-4 max-w-xs space-y-2 text-sm tabular-nums">
        {shape !== 'monthly' ? (
          <>
            <div className="flex justify-between gap-4">
              <dt className="text-[color:var(--text-2)]">{shape === 'both' ? 'One-off subtotal' : 'Subtotal'}</dt>
              <dd className="text-[color:var(--text)]">{formatMoney(totals.subtotal, currency)}</dd>
            </div>
            {quote.vatRate > 0 ? (
              <div className="flex justify-between gap-4">
                <dt className="text-[color:var(--text-2)]">VAT ({quote.vatRate}%)</dt>
                <dd className="text-[color:var(--text)]">{formatMoney(totals.vat_amount, currency)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4 border-t border-[color:var(--border)] pt-2 font-semibold">
              <dt className="text-[color:var(--text)]">{shape === 'both' ? 'One-off total' : 'Total'}</dt>
              <dd className="text-[color:var(--text)]">{formatMoney(totals.total, currency)}</dd>
            </div>
          </>
        ) : null}
        {shape !== 'one_off' ? (
          <>
            {shape === 'monthly' ? (
              <div className="flex justify-between gap-4">
                <dt className="text-[color:var(--text-2)]">Monthly subtotal</dt>
                <dd className="text-[color:var(--text)]">{formatMoney(totals.monthly.subtotal, currency)}</dd>
              </div>
            ) : null}
            {quote.vatRate > 0 ? (
              <div className={`flex justify-between gap-4 ${shape === 'both' ? 'pt-2' : ''}`}>
                <dt className="text-[color:var(--text-2)]">{shape === 'both' ? 'Monthly VAT' : 'VAT'} ({quote.vatRate}%)</dt>
                <dd className="text-[color:var(--text)]">{formatMoney(totals.monthly.vat_amount, currency)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4 border-t border-[color:var(--border)] pt-2 font-semibold">
              <dt className="text-[color:var(--text)]">Each month</dt>
              <dd className="text-[color:var(--text)]">{formatMoney(totals.monthly.total, currency)}</dd>
            </div>
            <p className="text-right text-xs text-[color:var(--text-3)]">{shape === 'monthly' ? 'Nothing upfront. ' : ''}Invoiced monthly, paid by Direct Debit</p>
          </>
        ) : null}
        {optionalOff.length > 0 ? (
          <p className="text-right text-xs text-[color:var(--text-3)]">
            {optionalOff.length} optional extra{optionalOff.length === 1 ? '' : 's'} not included
          </p>
        ) : null}
      </dl>

      {quote.paymentTerms ? (
        <div className="mt-6 border-t border-[color:var(--border)] pt-4">
          <p className="os-label">Payment terms</p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{quote.paymentTerms}</p>
        </div>
      ) : null}
      {notes.length > 0 ? (
        <div className="mt-6 border-t border-[color:var(--border)] pt-4">
          <p className="os-label">Good to know</p>
          <ul className="mt-2 space-y-1">
            {notes.map((line, i) => (
              <li key={i} className="flex gap-2 text-sm text-[color:var(--text-2)]">
                <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--text-3)]" />
                {line}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
