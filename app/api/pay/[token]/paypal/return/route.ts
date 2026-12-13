import { NextRequest, NextResponse } from 'next/server'
import { getInvoiceContextByToken } from '@/lib/invoices/public'
import { settlePayPalOrder } from '@/lib/paypal/checkout'
import { appOrigin } from '@/lib/site'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * PayPal sends the payer here after they approve. Captures the order straight
 * away so the invoice page they land on already says paid. PayPal adds the
 * order id as ?token=; it must belong to this invoice, or nothing happens.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const ctx = await getInvoiceContextByToken(token)
  if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const back = `${appOrigin()}/pay/${token}`

  const orderId = request.nextUrl.searchParams.get('token') ?? ''
  if (!/^[A-Z0-9]{8,40}$/i.test(orderId)) return NextResponse.redirect(back, 303)

  const admin = createAdminClient()
  const { data: order } = await admin
    .from('paypal_orders')
    .select('invoice_id')
    .eq('order_id', orderId)
    .maybeSingle<{ invoice_id: string }>()
  if (!order || order.invoice_id !== ctx.invoice.id) return NextResponse.redirect(back, 303)

  try {
    const result = await settlePayPalOrder(orderId)
    const flag = result === 'paid' ? 'paid' : result === 'pending' ? 'pending' : result === 'failed' ? 'declined' : 'cancelled'
    return NextResponse.redirect(`${back}?paypal=${flag}`, 303)
  } catch (err) {
    console.error('[pay] PayPal capture failed', err instanceof Error ? err.message : err)
    return NextResponse.redirect(`${back}?paypal=error`, 303)
  }
}
