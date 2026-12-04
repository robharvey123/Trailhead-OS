import { NextResponse } from 'next/server'
import { logInvoiceEvent } from '@/lib/invoices/events'
import { getInvoiceContextByToken } from '@/lib/invoices/public'
import { cardOfferedForInvoice, createCardLink } from '@/lib/revolut/card-links'
import { appOrigin } from '@/lib/site'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * "Pay by card" on the client invoice page. A plain form POST, so it works
 * without JavaScript: creates (or reuses) a Revolut checkout for the
 * outstanding balance and 303s the client to it. Revolut sends them back to
 * the invoice page, which settles the order straight away.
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
  // Also covers card being switched off for this invoice: the page does not show the button, and a stale form post lands here.
  if (!(await cardOfferedForInvoice(ctx.invoice.id))) return NextResponse.redirect(`${back}?card=unavailable`, 303)

  try {
    const link = await createCardLink({
      entityType: 'invoice',
      entityId: ctx.invoice.id,
      userId: null,
      redirectUrl: `${back}?paid=1`,
    })
    await logInvoiceEvent(ctx.invoice.id, 'card_checkout', { amount: link.amount, currency: link.currency })
    return NextResponse.redirect(link.checkout_url, 303)
  } catch (err) {
    console.error('[pay] card checkout failed', err instanceof Error ? err.message : err)
    return NextResponse.redirect(`${back}?card=error`, 303)
  }
}
