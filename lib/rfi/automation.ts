import { BRAND, COMPANY, EMAIL_FONT } from '@/lib/brand'
import { ownerPersonId } from '@/lib/cowork-tasks'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { notifyRob } from '@/lib/quotes/notify'
import { supabaseService } from '@/lib/supabase/service'
import type { RfiRequest } from '@/lib/rfi/types'

/**
 * Side effects around a live request: in-app notifications, tasks, the account
 * touchpoint and emails. Every function here is best effort: it logs and
 * returns, never throws, so a notification problem can never break a client's
 * save or submit.
 */

/** Next Monday to Friday after `from`, as YYYY-MM-DD in London. Bank holidays are not skipped. */
export function nextWorkingDay(from: Date = new Date()): string {
  const london = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(from)
  const d = new Date(`${london}T12:00:00Z`)
  do {
    d.setUTCDate(d.getUTCDate() + 1)
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6)
  return d.toISOString().slice(0, 10)
}

export function osRfiPath(requestId: string): string {
  return `/rfi/${requestId}`
}

/** The same in-app notification fan-out the Cowork task and invoice notices use. */
export async function notifyInApp(input: { title: string; body: string; link: string; type?: string }): Promise<void> {
  try {
    const { data: members, error } = await supabaseService.from('workspace_members').select('workspace_id, user_id').limit(20)
    if (error || !members?.length) return
    const { error: insError } = await supabaseService.from('notifications').insert(
      members.map((m) => ({
        workspace_id: m.workspace_id,
        user_id: m.user_id,
        type: input.type ?? 'system',
        title: input.title,
        body: input.body,
        link: input.link,
      }))
    )
    if (insError) console.error('[rfi] notification insert failed', insError.message)
  } catch (error) {
    console.error('[rfi] notification failed', error)
  }
}

/**
 * A task on the live task table (engagement_tasks), assigned to the owner and
 * due the next working day. Linked to the request's engagement or project when
 * it has one, so it lands on that board; otherwise it sits in My work.
 */
export async function createRfiTask(request: Pick<RfiRequest, 'id' | 'engagement_id' | 'project_id'>, title: string, description: string, priority: 'normal' | 'high' = 'normal'): Promise<void> {
  try {
    const owner = await ownerPersonId()
    const { error } = await supabaseService.from('engagement_tasks').insert({
      title,
      description,
      status: 'backlog',
      priority,
      due_date: nextWorkingDay(),
      labels: ['rfi'],
      engagement_id: request.engagement_id,
      project_id: request.project_id,
      assignee_person_id: owner,
      reporter_person_id: owner,
      position: 0,
    })
    if (error) console.error('[rfi] task insert failed', error.message)
  } catch (error) {
    console.error('[rfi] task failed', error)
  }
}

export async function logRfiTouchpoint(request: Pick<RfiRequest, 'account_id' | 'engagement_id'>, subject: string, body: string): Promise<void> {
  // Touchpoints hang off an account; a first-contact request has none yet.
  if (!request.account_id) return
  try {
    const { error } = await supabaseService.from('touchpoints').insert({
      account_id: request.account_id,
      engagement_id: request.engagement_id,
      type: 'note',
      subject,
      body,
      occurred_at: new Date().toISOString(),
    })
    if (error) console.error('[rfi] touchpoint insert failed', error.message)
  } catch (error) {
    console.error('[rfi] touchpoint failed', error)
  }
}

export async function emailRob(input: { subject: string; lines: string[]; requestId: string; replyTo?: string | null }): Promise<void> {
  try {
    await notifyRob({
      subject: input.subject,
      lines: input.lines,
      osPath: osRfiPath(input.requestId),
      replyTo: input.replyTo ?? undefined,
      pushTitle: input.subject,
      pushBody: input.lines[0] ?? '',
      tag: `rfi-${input.requestId}`,
    })
  } catch (error) {
    console.error('[rfi] Rob email failed', error)
  }
}

function clientEmailHtml(paragraphs: string[], linkUrl: string, buttonLabel: string): string {
  return `<div style="font-family:${EMAIL_FONT};font-size:16px;line-height:1.55;color:${BRAND.body};max-width:560px">
${paragraphs.map((p) => `<p style="margin:0 0 14px;white-space:pre-wrap">${escapeHtml(p)}</p>`).join('\n')}
<p style="margin:22px 0"><a href="${escapeHtml(linkUrl)}" style="display:inline-block;background:${BRAND.navy};color:${BRAND.paper};text-decoration:none;font-weight:600;padding:14px 24px;border-radius:999px">${escapeHtml(buttonLabel)}</a></p>
<p style="margin:0 0 4px;font-size:13px;color:${BRAND.slate}">Or copy this link: ${escapeHtml(linkUrl)}</p>
<p style="margin:24px 0 0;font-size:13px;color:${BRAND.slate}">${escapeHtml(COMPANY.name)}. ${escapeHtml(COMPANY.registered)}, company number ${escapeHtml(COMPANY.number)}.</p>
</div>`
}

export interface ClientEmailResult {
  sent: boolean
  reason?: string
}

/** The request email to the recipient. Replies go to the sender on the request. */
export async function sendRequestEmail(request: RfiRequest, url: string, to: string): Promise<ClientEmailResult> {
  if (!resend) return { sent: false, reason: 'Email sending is not set up (RESEND_API_KEY missing).' }
  const first = request.recipient_name?.trim().split(/\s+/)[0]
  const intro = request.intro_message?.trim() || `Hi${first ? ` ${first}` : ''}, I need a few details to build your website.`
  const paragraphs = [
    intro,
    ...(request.due_date ? [`It would help to have this by ${new Date(`${request.due_date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.`] : []),
    `Any questions, call ${request.from_name.split(' ')[0]} on ${request.from_phone}.`,
  ]
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    replyTo: request.from_email,
    subject: request.title,
    html: clientEmailHtml(paragraphs, url, 'Open your questions'),
    text: [...paragraphs, '', url].join('\n\n'),
  })
  if (error) {
    console.error('[rfi] request email failed', error)
    return { sent: false, reason: 'The email could not be sent. Copy the link and send it yourself.' }
  }
  return { sent: true }
}

/** Reminder: short, plain English, only the link. */
export async function sendReminderEmail(request: RfiRequest, url: string, to: string): Promise<ClientEmailResult> {
  if (!resend) return { sent: false, reason: 'RESEND_API_KEY missing' }
  const first = request.recipient_name?.trim().split(/\s+/)[0]
  const paragraphs = [
    `Hi${first ? ` ${first}` : ''},`,
    'Just a quick reminder about the website questions. Everything you have already answered is saved, so you can carry on where you left off.',
    `Thanks, ${request.from_name.split(' ')[0]}`,
  ]
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    replyTo: request.from_email,
    subject: `Reminder: ${request.title}`,
    html: clientEmailHtml(paragraphs, url, 'Carry on'),
    text: [...paragraphs, '', url].join('\n\n'),
  })
  if (error) {
    console.error('[rfi] reminder email failed', error)
    return { sent: false, reason: 'send failed' }
  }
  return { sent: true }
}

/** mailto: fallback when the OS cannot send email itself. */
export function mailtoLink(request: Pick<RfiRequest, 'title' | 'intro_message' | 'recipient_email'>, url: string): string {
  const body = `${request.intro_message?.trim() ?? ''}\n\n${url}`
  return `mailto:${encodeURIComponent(request.recipient_email ?? '')}?subject=${encodeURIComponent(request.title)}&body=${encodeURIComponent(body)}`
}
