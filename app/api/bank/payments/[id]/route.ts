import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { cancelSupplierPayment, refreshSupplierPayment } from '@/lib/revolut/payments'

export const runtime = 'nodejs'

/** Re-read the draft's state from Revolut. */
export async function PATCH(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  try {
    return NextResponse.json({ payment: await refreshSupplierPayment(id) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to check the payment' }, { status: 400 })
  }
}

/** Cancel a payment that has not been approved yet (deletes the draft in Revolut). */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  try {
    return NextResponse.json({ payment: await cancelSupplierPayment(id) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to cancel the payment' }, { status: 400 })
  }
}
