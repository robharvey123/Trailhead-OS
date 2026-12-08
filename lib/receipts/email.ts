// Receipts by email. Rob forwards or sends a receipt to the +receipts version
// of his own address (rob+receipts@..., which Gmail delivers to his inbox with
// no setup), or labels any email "Receipts" in Gmail. Every few minutes the
// cron reads those emails from the owner's Gmail and puts each PDF or photo
// attachment, or the email itself when it has none, into the receipt inbox.

import type { gmail_v1 } from 'googleapis'
import type { SupabaseClient } from '@supabase/supabase-js'
import { collectAttachments, extractBodies, getAttachmentBytes, getGmailClient } from '@/lib/google/gmail'
import { getOwnerToken } from '@/lib/google/mailbox'
import { createReceipt, processReceipt, receiptMime } from './service'

export const RECEIPTS_LABEL = 'Receipts'
const LOOKBACK_DAYS = 30
// Logos and tracking pixels in receipt emails are small images.
const MIN_IMAGE_BYTES = 12 * 1024
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

/** The plus address for receipts: RECEIPTS_EMAIL_ADDRESS, or local+receipts@domain of the owner's Google login. */
export function receiptsAddress(ownerEmail: string | null | undefined): string | null {
  const override = process.env.RECEIPTS_EMAIL_ADDRESS?.trim()
  if (override) return override.toLowerCase()
  const email = (ownerEmail ?? '').trim().toLowerCase()
  const at = email.indexOf('@')
  if (at <= 0) return null
  const local = email.slice(0, at).split('+')[0]
  return `${local}+receipts@${email.slice(at + 1)}`
}

/** Gmail search for receipt emails. */
export function receiptsQuery(address: string | null, days = LOOKBACK_DAYS): string {
  const who = address ? `(to:${address} OR deliveredto:${address} OR label:${RECEIPTS_LABEL.toLowerCase()})` : `label:${RECEIPTS_LABEL.toLowerCase()}`
  return `${who} newer_than:${days}d -in:trash -in:spam`
}

/** Which attachments to keep: PDFs and photos, skipping logos and signature images. */
export function pickAttachments(atts: Array<{ filename: string; mime_type: string; attachment_id: string; size_bytes: number }>) {
  return atts.filter((a) => {
    const mime = a.mime_type.toLowerCase()
    if (a.size_bytes > MAX_ATTACHMENT_BYTES) return false
    if (mime === 'application/pdf' || a.filename.toLowerCase().endsWith('.pdf')) return true
    if (mime.startsWith('image/')) return a.size_bytes >= MIN_IMAGE_BYTES
    return false
  })
}

function header(msg: gmail_v1.Schema$Message, name: string): string | null {
  return msg.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? null
}

async function setState(db: SupabaseClient, error: string | null) {
  await db.from('bank_connections').upsert(
    { provider: 'receipts_email', last_synced_at: new Date().toISOString(), last_sync_error: error },
    { onConflict: 'provider' }
  )
}

/** Pull new receipt emails into the inbox. Stops at the deadline and picks up next run. */
export async function pullReceiptEmails(db: SupabaseClient, opts: { deadline: number }): Promise<{ address: string | null; emails: number; receipts: number; error?: string }> {
  const token = await getOwnerToken()
  if (!token) return { address: null, emails: 0, receipts: 0, error: 'No Google account connected' }
  const address = receiptsAddress(token.email)
  let emails = 0
  let receipts = 0
  try {
    const gmail = await getGmailClient()
    const list = await gmail.users.messages.list({ userId: 'me', q: receiptsQuery(address), maxResults: 50 })
    const ids = (list.data.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id))
    if (ids.length === 0) {
      await setState(db, null)
      return { address, emails, receipts }
    }
    // Emails already read have a receipt whose source_ref is gmail:<id>:<part>.
    const since = new Date(Date.now() - (LOOKBACK_DAYS + 10) * 86400000).toISOString()
    const { data: seen } = await db.from('receipts').select('source_ref').eq('source', 'email').gte('created_at', since).limit(5000)
    const done = new Set(((seen ?? []) as Array<{ source_ref: string | null }>).map((r) => (r.source_ref ?? '').split(':')[1]))

    for (const id of ids) {
      if (done.has(id)) continue
      if (Date.now() > opts.deadline) break
      const { data: msg } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' })
      const from = header(msg, 'From')
      const subject = header(msg, 'Subject')
      const receivedAt = msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : null
      // Receipts the app sent itself (invoices to clients) are not costs.
      const labels = msg.labelIds ?? []
      if (labels.includes('SENT') && !labels.includes('INBOX')) continue
      emails += 1

      const files: Array<{ bytes: Uint8Array; mime: string; name: string | null; ref: string }> = []
      const atts = pickAttachments(collectAttachments(msg.payload ?? undefined))
      for (const [i, a] of atts.entries()) {
        const bytes = new Uint8Array(await getAttachmentBytes(id, a.attachment_id))
        const mime = receiptMime(a.mime_type.toLowerCase(), bytes)
        if (mime) files.push({ bytes, mime, name: a.filename, ref: `gmail:${id}:${i}` })
      }
      if (files.length === 0) {
        // An e-receipt in the email body (Uber, Trainline, app stores).
        const { html, text } = extractBodies(msg.payload ?? undefined)
        const body = html ?? text ?? ''
        files.push({
          bytes: new TextEncoder().encode(body || subject || ''),
          mime: html ? 'text/html' : 'text/plain',
          name: subject ? `${subject.slice(0, 80)}.${html ? 'html' : 'txt'}` : null,
          ref: `gmail:${id}:body`,
        })
      }
      for (const f of files) {
        try {
          const receiptId = await createReceipt(db, {
            bytes: f.bytes,
            mime: f.mime,
            fileName: f.name,
            source: 'email',
            sourceRef: f.ref,
            emailFrom: from,
            emailSubject: subject,
            emailReceivedAt: receivedAt,
          })
          receipts += 1
          if (Date.now() < opts.deadline) await processReceipt(db, receiptId)
        } catch (err) {
          // A duplicate (raced with another run) is fine; anything else stops this email only.
          if (!(err instanceof Error && /already in the inbox/.test(err.message))) console.error('[receipts] email receipt failed', id, err)
        }
      }
    }
    await setState(db, null)
    return { address, emails, receipts }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not read receipt emails'
    await setState(db, message.slice(0, 500))
    return { address, emails, receipts, error: message }
  }
}
