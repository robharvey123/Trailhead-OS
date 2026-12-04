import { NextRequest, NextResponse } from 'next/server'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { addPayee, listPayees } from '@/lib/revolut/payments'

export const runtime = 'nodejs'

/** Payees saved in Revolut (counterparties). Account numbers are masked. */
export async function GET() {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ payees: await listPayees() })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to load payees' }, { status: 502 })
  }
}

/** Save a new payee in Revolut. Bank details go straight to Revolut and are not stored here. */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  try {
    const payees = await addPayee({
      kind: body.kind === 'individual' ? 'individual' : 'company',
      name: text(body.name),
      currency: text(body.currency) || 'GBP',
      sort_code: text(body.sort_code),
      account_no: text(body.account_no),
      iban: text(body.iban),
      bic: text(body.bic),
    })
    return NextResponse.json({ payees }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to save the payee' }, { status: 400 })
  }
}
