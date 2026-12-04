import { NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { registerWebhook } from '@/lib/revolut/sync'

export const runtime = 'nodejs'

/** Register this app's webhook with Revolut and store its signing secret (encrypted). */
export async function POST() {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.trailheadholdings.uk'
  try {
    return NextResponse.json(await registerWebhook(appUrl))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to register webhook' }, { status: 500 })
  }
}
