import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { listSupplierPayments, queueSupplierPayment } from '@/lib/revolut/payments'
import type { SupabaseClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'

export async function GET() {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ payments: await listSupplierPayments(auth.supabase as unknown as SupabaseClient) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to load payments' }, { status: 500 })
  }
}

/**
 * Queue a supplier payment as a Revolut payment draft. No money moves until
 * the draft is approved in the Revolut app.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  try {
    const payment = await queueSupplierPayment(
      {
        counterparty_id: text(body.counterparty_id),
        counterparty_account_id: text(body.counterparty_account_id) || null,
        payee_name: text(body.payee_name),
        amount: Number(body.amount),
        currency: text(body.currency),
        reference: text(body.reference),
        note: text(body.note) || null,
        scheduled_for: text(body.scheduled_for) || null,
      },
      auth.user.id
    )
    return NextResponse.json({ payment }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to queue the payment' }, { status: 400 })
  }
}
