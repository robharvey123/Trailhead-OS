import { NextResponse } from 'next/server'
import { z } from 'zod'
import { resend } from '@/lib/email/resend'
import { mailtoLink, sendRequestEmail } from '@/lib/rfi/automation'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { whatsappMessage, whatsappUrl } from '@/lib/rfi/whatsapp'
import {
  RfiError,
  applyStatusAction,
  currentLinkUrl,
  duplicateRequest,
  extendLink,
  getRequestRow,
  issueLink,
  logRfiEvent,
  publicRequestShape,
  revokeLink,
} from '@/lib/rfi/server'

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['reopen', 'mark_reviewed', 'close', 'archive', 'unarchive', 'duplicate', 'revoke_link']) }),
  z.object({ action: z.enum(['create_link', 'regenerate_link']), days: z.number().int().min(1).max(365).optional() }),
  z.object({ action: z.literal('extend_link'), days: z.number().int().min(1).max(365).optional() }),
  z.object({ action: z.literal('send_email'), to: z.string().trim().email().optional() }),
  z.object({ action: z.literal('send_whatsapp'), phone: z.string().trim().max(40).optional() }),
])

type Params = { params: Promise<{ id: string }> }

/**
 * POST one action on a request. Link actions return the raw link once
 * (create_link, regenerate_link). send_email needs a live link: it reuses the
 * current one when it can be rebuilt, otherwise mints a new one. send_whatsapp
 * does the same and returns a wa.me link with the message prefilled; Rob sends
 * it from his own WhatsApp, so it is logged as sent when the link is built.
 */
export async function POST(request: Request, { params }: Params) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    const body = bodySchema.parse(await request.json())
    switch (body.action) {
      case 'create_link':
      case 'regenerate_link':
        return NextResponse.json({ link: await issueLink(id, { days: body.days }) })
      case 'revoke_link':
        return NextResponse.json(await revokeLink(id))
      case 'extend_link':
        return NextResponse.json(await extendLink(id, body.days ?? 30))
      case 'duplicate':
        return NextResponse.json({ request: await duplicateRequest(id) }, { status: 201 })
      case 'send_email': {
        const row = await getRequestRow(id)
        const to = body.to ?? row.recipient_email
        if (!to) throw new RfiError('Add the recipient email address first.', 400)
        let url = currentLinkUrl(row)
        if (!url) url = (await issueLink(id)).url
        const fresh = publicRequestShape(await getRequestRow(id))
        if (!resend) {
          return NextResponse.json({ sent: false, mailto: mailtoLink({ ...fresh, recipient_email: to }, url), url })
        }
        const result = await sendRequestEmail(fresh, url, to)
        if (result.sent) await logRfiEvent(id, 'sent', { by: 'email', to })
        return NextResponse.json({ ...result, url, mailto: result.sent ? null : mailtoLink({ ...fresh, recipient_email: to }, url) })
      }
      case 'send_whatsapp': {
        const row = await getRequestRow(id)
        if (row.status === 'closed') throw new RfiError('This request is closed. Reopen it before sending.', 409)
        const phone = body.phone || row.recipient_phone
        let url = currentLinkUrl(row)
        if (!url) url = (await issueLink(id)).url
        const text = whatsappMessage({ recipientName: row.recipient_name, title: row.title, fromName: row.from_name, url, dueDate: row.due_date })
        await logRfiEvent(id, 'sent', { by: 'whatsapp', to: phone || null })
        return NextResponse.json({ url, whatsapp_url: whatsappUrl(phone, text), text })
      }
      default:
        return NextResponse.json({ request: await applyStatusAction(id, body.action) })
    }
  } catch (error) {
    return rfiErrorResponse(error, 'That did not work. Please try again.')
  }
}
