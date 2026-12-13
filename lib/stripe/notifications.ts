import { createAdminClient } from '@/lib/supabase/admin'

/**
 * An invoice has just been paid (Stripe, PayPal, Revolut, GoCardless or Cowork).
 * Writes the bell notice for every workspace member and pushes to owners and
 * admins who leave "Payments received" on. Best effort: never throws.
 */
export async function sendInvoicePaidNotification(invoiceId: string, invoiceNumber: string) {
  const admin = createAdminClient()
  const link = `/invoicing/${invoiceId}`

  const bell = (async () => {
    const { data: members } = await admin.from('workspace_members').select('workspace_id, user_id').limit(10)
    if (!members?.length) return
    await admin.from('notifications').insert(
      members.map((member) => ({
        workspace_id: member.workspace_id,
        user_id: member.user_id,
        type: 'invoice',
        title: `Invoice paid - ${invoiceNumber}`,
        body: `Invoice ${invoiceNumber} has been paid.`,
        link,
      }))
    )
  })()

  const push = (async () => {
    // Loaded here so importing this module (bank feeds, their tests) doesn't build the service client.
    const { pushToUser } = await import('@/lib/push/server')
    const [{ data: invoice }, { data: admins }] = await Promise.all([
      admin.from('invoices').select('bill_to_name').eq('id', invoiceId).maybeSingle(),
      admin.from('profiles').select('id').in('role', ['owner', 'admin']),
    ])
    const who = (invoice?.bill_to_name as string | null | undefined)?.trim()
    await Promise.all(
      (admins ?? []).map((p) =>
        pushToUser(p.id as string, {
          title: `Payment received: ${invoiceNumber}`,
          body: who ? `${who} paid invoice ${invoiceNumber}` : `Invoice ${invoiceNumber} is paid`,
          url: link,
          tag: `invoice:${invoiceId}:paid`,
          category: 'push_payments',
        })
      )
    )
  })()

  const results = await Promise.allSettled([bell, push])
  for (const r of results) if (r.status === 'rejected') console.error('[invoice] paid notice failed', r.reason)
}
