import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { after } from 'next/server'
import { cache } from 'react'
import InvoicePayView from '@/components/invoice/InvoicePayView'
import { COMPANY } from '@/lib/brand'
import { getInvoiceBillToDisplay } from '@/lib/invoice-bill-to'
import { recordInvoiceView } from '@/lib/invoices/events'
import { getInvoiceContextByToken } from '@/lib/invoices/public'
import { paypalIsSandbox } from '@/lib/paypal/client'
import { paypalOfferedForInvoice } from '@/lib/paypal/checkout'
import { cardOfferedForInvoice, listCardLinks, settleOrder } from '@/lib/revolut/card-links'
import { createClient } from '@/lib/supabase/server'

/**
 * Client invoice page, reached by an unguessable 256-bit token. Shows what is
 * owed and the two ways to pay: card (Revolut checkout for the live balance,
 * so a part payment never leaves a stale amount) and bank transfer with copy
 * buttons. Every failure is the same notFound(), so the response never says why.
 */
export const dynamic = 'force-dynamic'

type Params = { token: string }

const loadContext = cache((token: string) => getInvoiceContextByToken(token))

const NOINDEX: Metadata['robots'] = {
  index: false,
  follow: false,
  nocache: true,
  googleBot: { index: false, follow: false, noimageindex: true },
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { token } = await params
  const ctx = await loadContext(token)
  return {
    title: { absolute: ctx ? `Invoice ${ctx.invoice.invoice_number} | ${ctx.companySettings?.company_name ?? COMPANY.name}` : 'Link no longer active' },
    description: null,
    robots: NOINDEX,
    referrer: 'no-referrer',
    openGraph: null,
    twitter: null,
  }
}

export default async function InvoicePayPage({
  params,
  searchParams,
}: {
  params: Promise<Params>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [{ token }, query] = await Promise.all([params, searchParams])
  let ctx = await loadContext(token)
  if (!ctx) notFound()

  // Back from Revolut checkout: read the order now rather than wait for the
  // webhook, so the client sees "paid" on the page they land on.
  const returnedFromCard = query.paid === '1'
  if (returnedFromCard && ctx.balance > 0.005) {
    const links = await listCardLinks('invoice', ctx.invoice.id).catch(() => [])
    const open = links.filter((l) => ['pending', 'processing', 'authorised'].includes(l.state))
    await Promise.all(open.map((l) => settleOrder(l.order_id).catch(() => null)))
    if (open.length > 0) ctx = (await getInvoiceContextByToken(token)) ?? ctx
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const billTo = getInvoiceBillToDisplay(ctx.invoice, ctx.contact, ctx.account)
  if (!user) {
    const h = await headers()
    const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip')?.trim() || 'unknown'
    const invoiceId = ctx.invoice.id
    const invoiceNumber = ctx.invoice.invoice_number
    after(() => recordInvoiceView({ invoiceId, token, ip, invoiceNumber, client: billTo.bill_to_name ?? null }))
  }

  const paypalFlag = typeof query.paypal === 'string' ? query.paypal : null
  const paypalReady = await paypalOfferedForInvoice(ctx.invoice.currency ?? 'GBP', Boolean(user), ctx.invoice.paypal_payment_override ?? null).catch(() => false)

  return (
    <InvoicePayView
      ctx={ctx}
      token={token}
      cardReady={await cardOfferedForInvoice(ctx.invoice.id)}
      paypalReady={paypalReady}
      paypalSandbox={paypalReady && paypalIsSandbox()}
      paypalStatus={
        paypalFlag === 'paid' || paypalFlag === 'pending' || paypalFlag === 'cancelled' || paypalFlag === 'declined' || paypalFlag === 'error' || paypalFlag === 'unavailable'
          ? paypalFlag
          : null
      }
      returnedFromCard={returnedFromCard}
      cardError={query.card === 'error' ? 'error' : query.card === 'unavailable' ? 'unavailable' : null}
    />
  )
}
