import { NextResponse } from 'next/server'
import { COMPANY } from '@/lib/brand'
import { getInvoiceContextByToken } from '@/lib/invoices/public'
import { paypalOfferedForInvoice, startInvoiceCheckout } from '@/lib/paypal/checkout'
import { appOrigin } from '@/lib/site'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * "Pay with PayPal or card" on the client invoice page. A plain form POST, so
 * it works without JavaScript: creates (or reuses) a PayPal order for the
 * outstanding balance and 303s the client to PayPal, where they can pay from
 * a PayPal account or by card as a guest.
 *
 * Public: the 256-bit token is the only credential, checked before anything
 * is touched. The amount always comes from the ledger, never the request.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const ctx = await getInvoiceContextByToken(token)
  if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const back = `${appOrigin()}/pay/${token}`
  if (ctx.balance <= 0.005) return NextResponse.redirect(back, 303)

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const currency = ctx.invoice.currency ?? 'GBP'
  if (!(await paypalOfferedForInvoice(currency, Boolean(user), ctx.invoice.paypal_payment_override ?? null))) return NextResponse.redirect(`${back}?paypal=unavailable`, 303)

  try {
    const checkout = await startInvoiceCheckout({
      invoiceId: ctx.invoice.id,
      brandName: ctx.companySettings?.company_name ?? COMPANY.name,
      returnUrl: `${appOrigin()}/api/pay/${token}/paypal/return`,
      cancelUrl: `${back}?paypal=cancelled`,
    })
    return NextResponse.redirect(checkout.url, 303)
  } catch (err) {
    console.error('[pay] PayPal checkout failed', err instanceof Error ? err.message : err)
    return NextResponse.redirect(`${back}?paypal=error`, 303)
  }
}
