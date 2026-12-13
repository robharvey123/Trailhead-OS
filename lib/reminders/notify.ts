import { BRAND, EMAIL_FONT } from '@/lib/brand'
import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'
import { pushToUser } from '@/lib/push/server'
import { resolveNotificationSettings } from '@/lib/push/categories'
import { appOrigin } from '@/lib/site'
import { supabaseService } from '@/lib/supabase/service'

/**
 * Fire follow-up reminders that have come due: a browser notification, a bell
 * notice in the OS and (unless turned off) an email, to whoever owns the
 * reminder. Each reminder is claimed by stamping reminded_at before anything
 * is sent, so two overlapping cron runs never send it twice.
 */

interface DueRow {
  id: string
  title: string
  description: string | null
  contact_id: string | null
  account_id: string | null
  assignee_person_id: string | null
  reporter_person_id: string | null
  created_by: string | null
  contact: { name: string } | null
  account: { name: string } | null
}

export function reminderPath(row: Pick<DueRow, 'id' | 'contact_id' | 'account_id'>): string {
  if (row.contact_id) return `/crm/contacts/${row.contact_id}`
  if (row.account_id) return `/crm/accounts/${row.account_id}`
  return `/my-work/${row.id}`
}

async function recipientUserId(row: DueRow, ownerUserId: string | null): Promise<string | null> {
  const personId = row.assignee_person_id ?? row.reporter_person_id
  if (personId) {
    const { data } = await supabaseService.from('profiles').select('id').eq('person_id', personId).limit(1).maybeSingle()
    if (data?.id) return data.id as string
  }
  return row.created_by ?? ownerUserId
}

async function sendEmail(userId: string, row: DueRow, who: string | null, path: string): Promise<boolean> {
  if (!resend) return false
  const { data } = await supabaseService.auth.admin.getUserById(userId)
  const to = data.user?.email
  if (!to) return false
  const url = `${appOrigin()}${path}`
  const lines = [row.title, who ? `About: ${who}` : null, row.description].filter(Boolean) as string[]
  const html = `<div style="font-family:${EMAIL_FONT};font-size:15px;line-height:1.5;max-width:560px">
${lines.map((l, i) => `<p style="margin:0 0 12px;color:${BRAND.body};white-space:pre-wrap${i === 0 ? ';font-weight:600' : ''}">${escapeHtml(l)}</p>`).join('')}
<p style="margin:20px 0 0"><a href="${escapeHtml(url)}" style="color:${BRAND.blueInk}">Open in Trailhead OS</a> to mark it done or snooze it.</p>
</div>`
  const { error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? DEFAULT_RESEND_FROM,
    to: [to],
    subject: `Reminder: ${row.title}`,
    html,
    text: [...lines, '', url].join('\n'),
  })
  if (error) console.error('[reminders] email failed', error)
  return !error
}

export async function sendDueReminders(now: Date = new Date(), limit = 50): Promise<{ sent: number; failed: string[] }> {
  const { data, error } = await supabaseService
    .from('engagement_tasks')
    .select('id, title, description, contact_id, account_id, assignee_person_id, reporter_person_id, created_by, contact:contacts(name), account:accounts(name)')
    .lte('remind_at', now.toISOString())
    .is('reminded_at', null)
    .in('status', ['backlog', 'in_progress', 'review'])
    .order('remind_at', { ascending: true })
    .limit(limit)
  if (error) throw new Error(error.message)
  const due = (data ?? []) as unknown as DueRow[]
  if (!due.length) return { sent: 0, failed: [] }

  const { data: claimed, error: claimError } = await supabaseService
    .from('engagement_tasks')
    .update({ reminded_at: now.toISOString() })
    .in('id', due.map((r) => r.id))
    .is('reminded_at', null)
    .select('id')
  if (claimError) throw new Error(claimError.message)
  const mine = new Set((claimed ?? []).map((r) => r.id as string))

  const { data: owner } = await supabaseService.from('profiles').select('id').eq('role', 'owner').limit(1).maybeSingle()
  const ownerUserId = (owner?.id as string | undefined) ?? null

  let sent = 0
  const failed: string[] = []
  for (const row of due.filter((r) => mine.has(r.id))) {
    try {
      const userId = await recipientUserId(row, ownerUserId)
      if (!userId) { failed.push(row.id); continue }
      const who = row.contact?.name ?? row.account?.name ?? null
      const path = reminderPath(row)
      const body = who ? `${who}${row.description ? `: ${row.description}` : ''}` : row.description ?? 'Follow-up due'

      const [{ data: profile }, { data: member }] = await Promise.all([
        supabaseService.from('profiles').select('notification_settings').eq('id', userId).maybeSingle(),
        supabaseService.from('workspace_members').select('workspace_id').eq('user_id', userId).limit(1).maybeSingle(),
      ])
      const settings = resolveNotificationSettings(profile?.notification_settings)

      await Promise.allSettled([
        pushToUser(userId, { title: row.title, body: body.slice(0, 180), url: path, tag: `reminder:${row.id}`, category: 'push_reminders' }),
        member?.workspace_id
          ? supabaseService.from('notifications').insert({
              workspace_id: member.workspace_id,
              user_id: userId,
              type: 'reminder',
              title: row.title,
              body: who,
              link: path,
            })
          : Promise.resolve(),
        !settings.email_reminders ? Promise.resolve(false) : sendEmail(userId, row, who, path),
      ])
      sent++
    } catch (err) {
      console.error('[reminders] send failed', row.id, err)
      failed.push(row.id)
    }
  }
  return { sent, failed }
}
