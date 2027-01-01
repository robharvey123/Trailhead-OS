import { DEFAULT_RESEND_FROM, resend } from '@/lib/email/resend'
import { escapeHtml } from '@/lib/escape-html'

/** Where alerts go: ALERT_EMAIL, else the NOTIFICATION_EMAIL every other OS email uses. */
export function alertRecipient(): string | null {
  return process.env.ALERT_EMAIL || process.env.NOTIFICATION_EMAIL || null
}

export function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://app.trailheadholdings.uk').replace(/\/$/, '')
}

/**
 * Send one alert email. Returns false (never throws) when Resend or the
 * recipient is not configured or the send fails: alerting must not be the
 * thing that breaks a request.
 */
export async function sendAlertEmail(
  subject: string,
  lines: string[],
  options: { attachments?: { filename: string; content: Buffer }[]; to?: string; footer?: { label: string; url: string } } = {}
): Promise<boolean> {
  const to = options.to ?? alertRecipient()
  const attachments = options.attachments
  const footer = options.footer ?? { label: 'Settings > System health', url: `${appUrl()}/settings/health` }
  if (!resend || !to) {
    console.error('[monitoring] alert not sent (Resend or ALERT_EMAIL/NOTIFICATION_EMAIL not set):', subject)
    return false
  }
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:14px;line-height:1.5;color:#111">${lines
    .map((l) => `<p style="margin:0 0 10px">${escapeHtml(l)}</p>`)
    .join('')}<p style="margin:16px 0 0;color:#666;font-size:12px">${escapeHtml(footer.label)}: ${escapeHtml(footer.url)}</p></div>`
  try {
    const { error } = await resend.emails.send({
      from: DEFAULT_RESEND_FROM,
      to,
      subject: `[Trailhead OS] ${subject}`,
      html,
      text: [...lines, '', `${footer.label}: ${footer.url}`].join('\n'),
      attachments,
    })
    if (error) {
      console.error('[monitoring] alert send failed:', error.message)
      return false
    }
    return true
  } catch (err) {
    console.error('[monitoring] alert send threw:', err)
    return false
  }
}
