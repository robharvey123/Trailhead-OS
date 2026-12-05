import type { Metadata } from 'next'
import Image from 'next/image'
import { notFound } from 'next/navigation'
import { COMPANY } from '@/lib/brand'
import { getCompanySettings } from '@/lib/company-settings'
import { gocardlessConfigured } from '@/lib/gocardless/client'
import { formatMoney } from '@/lib/money'
import { MANDATE_USABLE, loadRetainerByToken, monthlyTotals } from '@/lib/retainers/data'
import { longDate, ordinal } from '@/lib/retainers/schedule'
import { syncBillingRequest } from '@/lib/retainers/sync'
import { supabaseService } from '@/lib/supabase/service'

/**
 * Client page for setting up the Direct Debit on a retainer, reached by an
 * unguessable token. Shows what will be collected and when, then hands over to
 * GoCardless's hosted flow (bank details never touch Trailhead OS).
 */
export const dynamic = 'force-dynamic'

const NOINDEX: Metadata['robots'] = { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } }

export const metadata: Metadata = {
  title: { absolute: 'Set up your Direct Debit' },
  robots: NOINDEX,
  referrer: 'no-referrer',
}

export default async function DirectDebitPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [{ token }, query] = await Promise.all([params, searchParams])
  let retainer = await loadRetainerByToken(token)
  if (!retainer) notFound()

  // Back from GoCardless: read the result now rather than wait for the webhook.
  const returned = query.done === '1'
  if (returned && retainer.gocardless_billing_request_id && !MANDATE_USABLE.has(retainer.mandate_status ?? '')) {
    await syncBillingRequest(retainer.gocardless_billing_request_id).catch((err: unknown) => console.error('[direct-debit] return sync failed', err))
    retainer = (await loadRetainerByToken(token)) ?? retainer
  }

  const settings = await getCompanySettings(supabaseService).catch(() => null)
  const company = settings?.company_name ?? COMPANY.name
  const companyEmail = settings?.company_email || COMPANY.email
  const totals = monthlyTotals(retainer.lines, retainer.vat_rate)
  const ready = MANDATE_USABLE.has(retainer.mandate_status ?? '')
  const pending = !ready && returned
  const canStart = !ready && retainer.collection_method === 'direct_debit' && gocardlessConfigured() && retainer.status !== 'cancelled'
  const error = query.error === '1'

  return (
    <main className="thmock min-h-screen bg-[color:var(--surface)] px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-xl space-y-5">
        <header className="flex items-center gap-3">
          <Image src="/logo-icon.svg" alt="" width={32} height={32} className="h-8 w-8" />
          <span className="text-sm font-semibold text-[color:var(--text)]">{company}</span>
        </header>

        {ready ? (
          <div role="status" className="rounded-card border border-[color:var(--emerald)] bg-[var(--emerald-dim)] px-5 py-4 text-sm text-[color:var(--emerald-strong)]">
            Your Direct Debit is set up. Thank you. Each monthly invoice will be emailed to you and collected automatically.
          </div>
        ) : pending ? (
          <div role="status" className="rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-5 py-4 text-sm text-[color:var(--accent-strong)]">
            Thank you. Your Direct Debit is being confirmed with your bank. You will get an email from GoCardless when it is ready.
          </div>
        ) : error ? (
          <div role="status" className="rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] px-5 py-4 text-sm text-[color:var(--amber-strong)]">
            The Direct Debit setup could not be started just now. Please try again, or email {companyEmail}.
          </div>
        ) : null}

        <section className="os-card p-6 sm:p-8">
          <p className="os-label">Monthly retainer</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-[color:var(--text)]">{retainer.title}</h1>

          <ul className="mt-5 divide-y divide-[color:var(--border)] border-y border-[color:var(--border)] text-sm">
            {retainer.lines.map((line) => (
              <li key={line.id} className="flex justify-between gap-4 py-3">
                <span className="text-[color:var(--text)]">
                  {line.description}
                  {line.qty !== 1 ? <span className="text-[color:var(--text-3)]"> × {line.qty}</span> : null}
                </span>
                <span className="tabular-nums text-[color:var(--text-2)]">{formatMoney(line.qty * line.unit_price, 'GBP')}</span>
              </li>
            ))}
          </ul>
          <dl className="ml-auto mt-4 max-w-xs space-y-1 text-sm tabular-nums">
            {retainer.vat_rate > 0 ? (
              <div className="flex justify-between gap-4">
                <dt className="text-[color:var(--text-2)]">VAT ({retainer.vat_rate}%)</dt>
                <dd>{formatMoney(totals.vat_amount, 'GBP')}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4 font-semibold text-[color:var(--text)]">
              <dt>Each month</dt>
              <dd>{formatMoney(totals.total, 'GBP')}</dd>
            </div>
          </dl>

          <p className="mt-6 text-sm text-[color:var(--text-2)]">
            Invoiced on the {ordinal(retainer.billing_day)} of each month
            {retainer.next_invoice_date ? `, starting ${longDate(retainer.next_invoice_date)}` : ''}. You get the invoice by email about a week before
            the money is collected, and you can cancel the Direct Debit at any time through your bank.
          </p>

          {canStart ? (
            <form action={`/api/direct-debit/${token}/start`} method="post" className="mt-6">
              <button type="submit" className="btn btn-primary w-full justify-center py-3 text-base">
                Set up Direct Debit
              </button>
              <p className="mt-2 text-center text-xs text-[color:var(--text-3)]">
                Secure setup with GoCardless, protected by the Direct Debit Guarantee. It takes about a minute.
              </p>
            </form>
          ) : null}
          {!ready && retainer.collection_method === 'bank_transfer' ? (
            <p className="mt-6 text-sm text-[color:var(--text-2)]">This retainer is paid by bank transfer. Each invoice shows the bank details.</p>
          ) : null}
        </section>

        <footer className="pb-6 text-center text-xs text-[color:var(--text-3)]">
          <p>
            Questions? Email{' '}
            <a href={`mailto:${companyEmail}`} className="font-medium text-[color:var(--accent-strong)] underline underline-offset-2">
              {companyEmail}
            </a>
          </p>
          <p className="mt-2">
            {company}
            {settings?.company_number ? `, registered in England and Wales, company number ${settings.company_number}` : ''}
          </p>
        </footer>
      </div>
    </main>
  )
}
