import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { RECEIPTS_BUCKET } from '@/lib/receipts/service'

export const runtime = 'nodejs'

/** Open a receipt's file. Owner/admin only. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const { data } = await auth.supabase.from('receipts').select('file_path').eq('id', id).maybeSingle<{ file_path: string }>()
  if (!data?.file_path) return NextResponse.json({ error: 'Receipt not found' }, { status: 404 })
  const { data: signed, error } = await createAdminClient().storage.from(RECEIPTS_BUCKET).createSignedUrl(data.file_path, 60 * 10)
  if (error || !signed?.signedUrl) return NextResponse.json({ error: error?.message || 'Failed to open the receipt' }, { status: 500 })
  return NextResponse.redirect(signed.signedUrl)
}
