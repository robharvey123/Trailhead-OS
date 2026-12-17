import { after } from 'next/server'
import { supabaseService } from '@/lib/supabase/service'
import { pushToUser } from '@/lib/push/server'
import { getOwnerToken } from '@/lib/google/mailbox'
import { PIXEL_GIF, classifyOpen, decideOpen, isTrackingToken, requestIp, OPEN_SOURCE_LABELS } from '@/lib/email/tracking'

// The email open pixel. Public (recipients' mail clients fetch it with no
// session), so it always answers with the same transparent GIF whatever the
// token, and never says whether the token was known. Recording happens after
// the response so the image is never slow.

export const dynamic = 'force-dynamic'

/** Repeat fetches from the same client this close together are one open. */
const DEDUPE_MS = 60_000

function gif(): Response {
  return new Response(new Uint8Array(PIXEL_GIF), {
    status: 200,
    headers: {
      'Content-Type': 'image/gif',
      'Content-Length': String(PIXEL_GIF.length),
      // Never cached, so every open reaches us.
      'Cache-Control': 'no-store, no-cache, must-revalidate, private, max-age=0',
      Pragma: 'no-cache',
      Expires: '0',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
    },
  })
}

type LogRow = {
  id: string
  subject: string | null
  sent_at: string | null
  created_at: string
  gmail_thread_id: string | null
  to_addresses: string[] | null
  mailbox_user_id: string | null
  tracking_sender_ip: string | null
  open_count: number
  opens_maybe_automatic: boolean
}

async function record(token: string, ip: string | null, userAgent: string | null): Promise<void> {
  const { data } = await supabaseService
    .from('email_logs')
    .select('id, subject, sent_at, created_at, gmail_thread_id, to_addresses, mailbox_user_id, tracking_sender_ip, open_count, opens_maybe_automatic')
    .eq('tracking_token', token)
    .maybeSingle()
  const log = data as LogRow | null
  if (!log) return

  const now = new Date()
  const { data: recent } = await supabaseService
    .from('email_opens')
    .select('id')
    .eq('email_log_id', log.id)
    .eq('ip', ip ?? '')
    .eq('user_agent', userAgent ?? '')
    .gte('opened_at', new Date(now.getTime() - DEDUPE_MS).toISOString())
    .limit(1)
  if (recent && recent.length > 0) return

  const source = classifyOpen(userAgent)
  const decision = decideOpen({ sentAt: log.sent_at ?? log.created_at, openedAt: now, ip, senderIp: log.tracking_sender_ip, source })

  await supabaseService.from('email_opens').insert({
    email_log_id: log.id,
    opened_at: now.toISOString(),
    ip,
    user_agent: userAgent ? userAgent.slice(0, 500) : null,
    source,
    counted: decision.counted,
    maybe_automatic: decision.maybeAutomatic,
    ignored_reason: decision.counted ? null : decision.reason,
  })
  if (!decision.counted) return

  await supabaseService.rpc('record_email_open', {
    p_log_id: log.id,
    p_opened_at: now.toISOString(),
    p_maybe_automatic: decision.maybeAutomatic,
  })

  // Push once, on the first open that looks like a person (not Apple's prefetch).
  const firstRealOpen = !decision.maybeAutomatic && (log.open_count === 0 || log.opens_maybe_automatic)
  if (!firstRealOpen) return
  const userId = log.mailbox_user_id ?? (await getOwnerToken())?.user_id ?? null
  if (!userId) return
  const who = log.to_addresses?.[0] ?? 'Your email'
  const more = (log.to_addresses?.length ?? 0) > 1 ? ` (+${log.to_addresses!.length - 1})` : ''
  await pushToUser(userId, {
    title: `${who}${more} opened your email`,
    body: `${log.subject || '(no subject)'} · ${OPEN_SOURCE_LABELS[source]}`,
    url: log.gmail_thread_id ? `/inbox?thread=${encodeURIComponent(log.gmail_thread_id)}` : '/inbox',
    tag: `email-open:${log.id}`,
    category: 'push_email_opens',
  })
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params
  const token = raw.replace(/\.gif$/i, '')
  if (isTrackingToken(token)) {
    const ip = requestIp(request.headers)
    const userAgent = request.headers.get('user-agent')
    after(async () => {
      try {
        await record(token, ip, userAgent)
      } catch (err) {
        console.error('[email-open] record failed', err)
      }
    })
  }
  return gif()
}
