import { NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { registerMerchantWebhook } from '@/lib/revolut/card-links'

export const runtime = 'nodejs'

/** Register the card payment webhook with Revolut and store its signing secret (encrypted). */
export async function POST() {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await registerMerchantWebhook())
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to register webhook' }, { status: 500 })
  }
}
