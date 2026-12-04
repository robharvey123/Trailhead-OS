import Image from 'next/image'
import CopyValue from '@/components/invoice/CopyValue'
import { COMPANY } from '@/lib/brand'
import { getInvoiceBillToDisplay } from '@/lib/invoice-bill-to'
import { bankTransferRows } from '@/lib/invoices/bank'
import type { InvoiceBundle } from '@/lib/invoices/bundle'
import { daysBetween, formatInvoiceDate, londonDate } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import { OUR_CHARGES_LINE } from '@/lib/remittance'

/**
 * The client invoice page body. Pure presentation: the route loads the data,
 * settles any card checkout and decides whether card payment is available.
 */
export default function InvoicePayView({
  ctx,
  token,
  cardReady: cardAvailable,
  returnedFromCard,
  cardError,
}: {
  ctx: InvoiceBundle
  token: string
  cardReady: boolean
  returnedFromCard: boolean
  cardError: 'error' | 'unavailable' | null
}) {
  const billTo = getInvoiceBillToDisplay(ctx.invoice, ctx.contact, ctx.account)
  const { invoice, totals, amountPaid, balance, companySettings, payments } = ctx
  const currency = invoice.currency ?? 'GBP'
  const company = companySettings?.company_name ?? COMPANY.name
  const companyEmail = companySettings?.company_email || COMPANY.email
  const settled = balance <= 0.005
  const today = londonDate()
  const overdueDays = invoice.due_date && !settled ? daysBetween(invoice.due_date, today) : 0
  const { rows: bankRows, swift } = bankTransferRows(ctx)
  const cardReady = !settled && cardAvailable
  const stripeLink = !settled && !cardReady && currency === 'GBP' && amountPaid === 0 ? invoice.stripe_payment_link ?? null : null
  const lastPaidOn = payments.reduce<string | null>((max, p) => (!max || p.paid_on > max ? p.paid_on : max), null)

  const status = settled
    ? { text: `Paid${lastPaidOn ? ` on ${formatInvoiceDate(lastPaidOn)}` : ''}`, cls: 'bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]' }
    : overdueDays > 0
      ? { text: `Overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}`, cls: 'bg-[var(--amber-dim)] text-[color:var(--amber-strong)]' }
      : invoice.due_date
        ? { text: overdueDays === 0 ? 'Due today' : `Due ${formatInvoiceDate(invoice.due_date)}`, cls: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' }
        : { text: 'Awaiting payment', cls: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' }

  const banner = returnedFromCard
    ? settled
      ? { tone: 'ok', text: 'Thank you. Your payment has been received and a receipt is on its way to your inbox.' }
      : { tone: 'info', text: 'Thank you. Your card payment is being processed. This page will show it as paid once it clears, usually within a minute.' }
    : cardError === 'error'
      ? { tone: 'warn', text: 'Card payment could not be started just now. Please try again, or pay by bank transfer below.' }
      : cardError === 'unavailable'
        ? { tone: 'warn', text: 'Card payment is not available on this invoice. Please pay by bank transfer below.' }
        : null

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
    <main className="thmock min-h-screen bg-[color:var(--surface)] px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-2xl space-y-5">
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Image src="/logo-icon.svg" alt="" width={32} height={32} className="h-8 w-8" />
            <span className="text-sm font-semibold text-[color:var(--text)]">{company}</span>
          </div>
          <a
            href={`/api/pay/${token}/pdf`}
            className="rounded-pill border border-[color:var(--border)] bg-[var(--bg)] px-4 py-2 text-sm font-medium text-[color:var(--text-2)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--text)]"
          >
            Download PDF
          </a>
        </header>

        {banner ? (
          <div
            role="status"
            className={`rounded-card border px-5 py-4 text-sm ${
              banner.tone === 'ok'
                ? 'border-[color:var(--emerald)] bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]'
                : banner.tone === 'warn'
                  ? 'border-[color:var(--amber)] bg-[var(--amber-dim)] text-[color:var(--amber-strong)]'
                  : 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
            }`}
          >
            {banner.text}
          </div>
        ) : null}

        <section className="os-card p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="os-label">Invoice {invoice.invoice_number}</p>
              {billTo.bill_to_name ? <p className="mt-1 text-sm text-[color:var(--text-2)]">For {billTo.bill_to_name}</p> : null}
            </div>
            <span className={`rounded-pill px-3 py-1 text-xs font-semibold ${status.cls}`}>{status.text}</span>
          </div>

          <p className="mt-6 text-sm text-[color:var(--text-2)]">{settled ? 'Total paid' : amountPaid > 0 ? 'Balance to pay' : 'Amount due'}</p>
          <p className="mt-1 text-4xl font-bold tracking-tight text-[color:var(--text)] sm:text-5xl">
            {formatMoney(settled ? totals.total : balance, currency)}
          </p>
          {amountPaid > 0 && !settled ? (
            <p className="mt-2 text-sm text-[color:var(--text-2)]">
              {formatMoney(amountPaid, currency)} of {formatMoney(totals.total, currency)} already received. Thank you.
            </p>
          ) : null}

          {!settled ? (
            <div className="mt-6 space-y-3">
              {cardReady ? (
                <form action={`/api/pay/${token}/card`} method="post">
                  <button type="submit" className="btn btn-primary w-full justify-center py-3 text-base">
                    Pay {formatMoney(balance, currency)} by card
                  </button>
                </form>
              ) : stripeLink ? (
                <a href={stripeLink} className="btn btn-primary w-full justify-center py-3 text-base">
                  Pay {formatMoney(balance, currency)} online
                </a>
              ) : null}
              {cardReady || stripeLink ? (
                <p className="text-center text-xs text-[color:var(--text-3)]">
                  Secure checkout by Revolut. Your payment is recorded against this invoice automatically.
                </p>
              ) : null}
            </div>
          ) : null}
        </section>

        {!settled && bankRows.length > 0 ? (
          <section className="os-card p-6 sm:p-8">
            <h2 className="os-section-title">{cardReady || stripeLink ? 'Or pay by bank transfer' : 'Pay by bank transfer'}</h2>
            <p className="mt-1 text-sm text-[color:var(--text-2)]">
              Send {formatMoney(balance, currency)} in {currency} and use the reference below so it is matched to this invoice.
            </p>
            <div className="mt-4">
              {bankRows.map(([label, value]) => (
                <CopyValue key={`${label}-${value}`} label={label} value={value} emphasise={label === 'Reference'} />
              ))}
            </div>
            {swift ? <p className="mt-3 text-xs text-[color:var(--text-3)]">{OUR_CHARGES_LINE}</p> : null}
          </section>
        ) : null}

        <section className="os-card p-6 sm:p-8">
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
              <p className="mt-2 text-sm font-medium text-[color:var(--text)]">{billTo.bill_to_name ?? 'Client'}</p>
              {billLines.map((line) => (
                <p key={line} className="whitespace-pre-wrap text-sm text-[color:var(--text-2)]">{line}</p>
              ))}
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
                    <td className="py-3 pl-3 text-right text-[color:var(--text-2)]">{item.qty}</td>
                    <td className="hidden whitespace-nowrap py-3 pl-3 text-right text-[color:var(--text-2)] sm:table-cell">{formatMoney(item.unit_price, currency)}</td>
                    <td className="whitespace-nowrap py-3 pl-3 text-right text-[color:var(--text)]">{formatMoney(item.qty * item.unit_price, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="ml-auto mt-4 max-w-xs space-y-2 text-sm">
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
        </section>

        <footer className="pb-6 text-center text-xs text-[color:var(--text-3)]">
          <p>
            Questions about this invoice? Email{' '}
            <a href={`mailto:${companyEmail}?subject=${encodeURIComponent(`Invoice ${invoice.invoice_number}`)}`} className="font-medium text-[color:var(--accent-strong)] underline underline-offset-2">
              {companyEmail}
            </a>
          </p>
          <p className="mt-2">
            {company}
            {companySettings?.company_number ? `, registered in England and Wales, company number ${companySettings.company_number}` : ''}
          </p>
        </footer>
      </div>
    </main>
  )
}
