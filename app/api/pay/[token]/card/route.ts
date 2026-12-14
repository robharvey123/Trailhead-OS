import { NextResponse } from 'next/server'
import { COMPANY } from '@/lib/brand'
import { logInvoiceEvent } from '@/lib/invoices/events'
import { getInvoiceContextByToken } from '@/lib/invoices/public'
import { createCardLink } from '@/lib/revolut/card-links'
import { appOrigin } from '@/lib/site'
import { cardProviderForInvoice, startStripeCheckout } from '@/lib/stripe/checkout'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * "Pay by card" on the client invoice page. A plain form POST, so it works
 * without JavaScript: creates (or reuses) a checkout for the outstanding
 * balance and 303s the client to it.
 *
 * Stripe takes the card (with Apple Pay and Google Pay) once it is set up and
 * live for clients; Revolut checkout is the fallback. Stripe sends the client
 * back with ?stripe=paid&session_id=, Revolut with ?paid=1, and the invoice
 * page settles either straight away.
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
  // Also covers card being switched off for this invoice: the page does not show the button, and a stale form post lands here.
  const provider = await cardProviderForInvoice(ctx.invoice, Boolean(user)).catch(() => null)
  if (!provider) return NextResponse.redirect(`${back}?card=unavailable`, 303)

  try {
    if (provider === 'stripe') {
      const checkout = await startStripeCheckout({
        invoiceId: ctx.invoice.id,
        brandName: ctx.companySettings?.company_name ?? COMPANY.name,
        successUrl: `${back}?stripe=paid&session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${back}?stripe=cancelled`,
        customerEmail: ctx.contact?.email ?? null,
      })
      return NextResponse.redirect(checkout.url, 303)
    }
    const link = await createCardLink({
      entityType: 'invoice',
      entityId: ctx.invoice.id,
      userId: null,
      redirectUrl: `${back}?paid=1`,
    })
    await logInvoiceEvent(ctx.invoice.id, 'card_checkout', { amount: link.amount, currency: link.currency })
    return NextResponse.redirect(link.checkout_url, 303)
  } catch (err) {
    console.error('[pay] card checkout failed', provider, err instanceof Error ? err.message : err)
    return NextResponse.redirect(`${back}?card=error`, 303)
  }
}
