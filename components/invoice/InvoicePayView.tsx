import Image from 'next/image'
import CopyValue from '@/components/invoice/CopyValue'
import InvoiceDocument from '@/components/invoice/InvoiceDocument'
import { COMPANY } from '@/lib/brand'
import { getInvoiceBillToDisplay } from '@/lib/invoice-bill-to'
import { bankTransferRows } from '@/lib/invoices/bank'
import type { InvoiceBundle } from '@/lib/invoices/bundle'
import { daysBetween, formatInvoiceDate, londonDate } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import { OUR_CHARGES_LINE } from '@/lib/remittance'
import { invoiceNumberLabel } from '@/lib/invoices/revision-rules'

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
  paypalReady: paypalAvailable = false,
  paypalSandbox = false,
  paypalStatus = null,
  cardProvider = null,
  stripeTest = false,
  stripeStatus = null,
}: {
  ctx: InvoiceBundle
  token: string
  cardReady: boolean
  returnedFromCard: boolean
  cardError: 'error' | 'unavailable' | null
  /** PayPal checkout (PayPal account or card as a guest) is offered. */
  paypalReady?: boolean
  /** Sandbox: only shown to a signed-in OS user, labelled as a test. */
  paypalSandbox?: boolean
  paypalStatus?: 'paid' | 'pending' | 'cancelled' | 'declined' | 'error' | 'unavailable' | null
  /** Who takes the card: Stripe (card, Apple Pay, Google Pay) or Revolut. */
  cardProvider?: 'stripe' | 'revolut' | null
  /** Stripe on test keys, or live but not yet switched on for clients: only a signed-in OS user sees it. */
  stripeTest?: boolean
  /** Back from Stripe checkout. */
  stripeStatus?: 'paid' | 'pending' | 'cancelled' | null
}) {
  const billTo = getInvoiceBillToDisplay(ctx.invoice, ctx.contact, ctx.account, ctx.accountsContact)
  const { invoice, totals, amountPaid, balance, companySettings, payments } = ctx
  const currency = invoice.currency ?? 'GBP'
  const company = companySettings?.company_name ?? COMPANY.name
  const companyEmail = companySettings?.company_email || COMPANY.email
  const settled = balance <= 0.005
  const today = londonDate()
  const overdueDays = invoice.due_date && !settled ? daysBetween(invoice.due_date, today) : 0
  const directDebit = !settled ? ctx.directDebit : null
  const { rows: allBankRows, swift } = bankTransferRows(ctx)
  const bankRows = directDebit ? [] : allBankRows
  const cardReady = !settled && !directDebit && cardAvailable
  const paypalReady = !settled && !directDebit && paypalAvailable
  const stripeLink = !settled && !directDebit && !cardReady && !paypalReady && currency === 'GBP' && amountPaid === 0 ? invoice.stripe_payment_link ?? null : null
  const lastPaidOn = payments.reduce<string | null>((max, p) => (!max || p.paid_on > max ? p.paid_on : max), null)

  const status = settled
    ? { text: `Paid${lastPaidOn ? ` on ${formatInvoiceDate(lastPaidOn)}` : ''}`, cls: 'bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]' }
    : overdueDays > 0
      ? { text: `Overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}`, cls: 'bg-[var(--amber-dim)] text-[color:var(--amber-strong)]' }
      : invoice.due_date
        ? { text: overdueDays === 0 ? 'Due today' : `Due ${formatInvoiceDate(invoice.due_date)}`, cls: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' }
        : { text: 'Awaiting payment', cls: 'bg-[var(--accent-dim)] text-[color:var(--accent-strong)]' }

  const paypalBanner =
    paypalStatus === 'paid'
      ? settled
        ? { tone: 'ok', text: 'Thank you. Your PayPal payment has been received and a receipt is on its way to your inbox.' }
        : { tone: 'ok', text: 'Thank you. Your PayPal payment has been received.' }
      : paypalStatus === 'pending'
        ? { tone: 'info', text: 'Thank you. PayPal is still processing your payment. This page will show it as paid once it clears.' }
        : paypalStatus === 'declined'
          ? { tone: 'warn', text: 'PayPal could not take the payment. Please try again with another card or account, or pay by bank transfer below.' }
          : paypalStatus === 'error'
            ? { tone: 'warn', text: 'PayPal could not be reached just now. Please try again, or pay by bank transfer below.' }
            : paypalStatus === 'unavailable'
              ? { tone: 'warn', text: 'PayPal is not available on this invoice. Please pay by bank transfer below.' }
              : null
  const stripeBanner =
    stripeStatus === 'paid'
      ? settled
        ? { tone: 'ok', text: 'Thank you. Your card payment has been received and this invoice is paid.' }
        : { tone: 'ok', text: 'Thank you. Your card payment has been received.' }
      : stripeStatus === 'pending'
        ? { tone: 'info', text: 'Thank you. Your payment is still clearing. This page will show it as paid once it does.' }
        : stripeStatus === 'cancelled'
          ? { tone: 'info', text: 'Card payment cancelled. Nothing has been taken. You can try again, or pay by bank transfer.' }
          : null
  const banner = stripeBanner ?? paypalBanner ?? (returnedFromCard
    ? settled
      ? { tone: 'ok', text: 'Thank you. Your payment has been received and a receipt is on its way to your inbox.' }
      : { tone: 'info', text: 'Thank you. Your card payment is being processed. This page will show it as paid once it clears, usually within a minute.' }
    : cardError === 'error'
      ? { tone: 'warn', text: 'Card payment could not be started just now. Please try again, or pay by bank transfer below.' }
      : cardError === 'unavailable'
        ? { tone: 'warn', text: 'Card payment is not available on this invoice. Please pay by bank transfer below.' }
        : null)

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
              <p className="os-label">Invoice {invoiceNumberLabel(invoice.invoice_number, invoice.revision)}</p>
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

          {directDebit ? (
            <div className="mt-6 border-t border-[color:var(--border)] pt-5">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Paid by Direct Debit</h2>
              <p className="mt-1 text-sm text-[color:var(--text-2)]">
                We will collect {formatMoney(balance, currency)} from your account
                {directDebit.chargeDate ? ` on or just after ${formatInvoiceDate(directDebit.chargeDate)}` : ''}. There is nothing you need to do.
              </p>
            </div>
          ) : null}

          {!settled && bankRows.length > 0 ? (
            <div className="mt-6 border-t border-[color:var(--border)] pt-5">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Pay by bank transfer</h2>
              <p className="mt-1 text-sm text-[color:var(--text-2)]">
                Send {formatMoney(balance, currency)} in {currency} and use the reference below so it is matched to this invoice.
              </p>
              <div className="mt-3">
                {bankRows.map(([label, value]) => (
                  <CopyValue key={`${label}-${value}`} label={label} value={value} emphasise={label === 'Reference'} />
                ))}
              </div>
              {swift ? <p className="mt-3 text-xs text-[color:var(--text-3)]">{OUR_CHARGES_LINE}</p> : null}
            </div>
          ) : null}

          {!settled && (cardReady || stripeLink || paypalReady) ? (
            <div className="mt-6 space-y-2 border-t border-[color:var(--border)] pt-5">
              {bankRows.length > 0 ? (
                <p className="text-sm text-[color:var(--text-2)]">
                  {cardReady && paypalReady ? 'Prefer to pay by card or PayPal?' : paypalReady && !cardReady && !stripeLink ? 'Prefer to pay with PayPal?' : 'Prefer to pay by card?'}
                </p>
              ) : null}
              {cardReady ? (
                <form action={`/api/pay/${token}/card`} method="post">
                  <button type="submit" className="btn btn-primary w-full justify-center py-3 text-base">
                    Pay {formatMoney(balance, currency)} by card
                  </button>
                  {cardProvider === 'stripe' ? (
                    <p className="mt-1.5 text-center text-xs text-[color:var(--text-3)]">Card, Apple Pay or Google Pay</p>
                  ) : null}
                </form>
              ) : stripeLink ? (
                <a href={stripeLink} className="btn btn-primary w-full justify-center py-3 text-base">
                  Pay {formatMoney(balance, currency)} by card
                </a>
              ) : null}
              {paypalReady ? (
                <form action={`/api/pay/${token}/paypal`} method="post">
                  <button type="submit" className="btn btn-primary w-full justify-center py-3 text-base">
                    {cardReady ? `Pay ${formatMoney(balance, currency)} with PayPal` : `Pay ${formatMoney(balance, currency)} with PayPal or card`}
                  </button>
                </form>
              ) : null}
              {cardReady && cardProvider === 'stripe' && stripeTest ? (
                <p className="text-center text-xs font-medium text-[color:var(--amber-strong)]">Stripe card checkout is only visible to you while signed in. Clients see it once Stripe is live for clients.</p>
              ) : null}
              {paypalReady && paypalSandbox ? (
                <p className="text-center text-xs font-medium text-[color:var(--amber-strong)]">PayPal test mode. Only you can see this button while signed in.</p>
              ) : null}
              <p className="text-center text-xs text-[color:var(--text-3)]">Secure checkout. Your payment is recorded against this invoice automatically.</p>
            </div>
          ) : null}
        </section>

        <section className="os-card p-6 sm:p-8">
          <InvoiceDocument
            invoice={invoice}
            billTo={billTo}
            companySettings={companySettings}
            totals={totals}
            amountPaid={amountPaid}
            balance={balance}
          />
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
