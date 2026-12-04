import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** Open the receipt pulled from Revolut for one bank transaction. Owner/admin only. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params

  const { data: tx } = await auth.supabase
    .from('bank_transactions')
    .select('receipt_path')
    .eq('id', id)
    .maybeSingle<{ receipt_path: string | null }>()
  if (!tx?.receipt_path) return NextResponse.json({ error: 'No receipt found' }, { status: 404 })

  const { data, error } = await createAdminClient().storage.from('receipts').createSignedUrl(tx.receipt_path, 60 * 10)
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: error?.message || 'Failed to open the receipt' }, { status: 500 })
  }
  return NextResponse.redirect(data.signedUrl)
}
