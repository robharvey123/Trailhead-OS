import { NextResponse } from 'next/server'
import { requireMessagingOwner } from '@/lib/messaging/owner'
import { syncContactsWhatsApp } from '@/lib/messaging/record-sync'

export const runtime = 'nodejs'
export const maxDuration = 120

/** Owner only. Catch up WhatsApp for one contact ({ contactId }) or an account's people ({ accountId }). */
export async function POST(request: Request) {
  const auth = await requireMessagingOwner()
  if ('response' in auth) return auth.response
  const body = (await request.json().catch(() => null)) as { contactId?: unknown; accountId?: unknown } | null
  let contactIds: string[] = []
  if (typeof body?.contactId === 'string') contactIds = [body.contactId]
  else if (typeof body?.accountId === 'string') {
    const { data } = await auth.service.from('contacts').select('id').eq('account_id', body.accountId).not('phone', 'is', null)
    contactIds = ((data ?? []) as Array<{ id: string }>).map((c) => c.id)
  } else {
    return NextResponse.json({ error: 'Give a contactId or an accountId' }, { status: 400 })
  }
  try {
    return NextResponse.json(await syncContactsWhatsApp(auth.service, contactIds))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'WhatsApp sync failed' }, { status: 502 })
  }
}
