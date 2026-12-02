/**
 * WhatsApp sending for information requests. Client-safe: no server imports.
 * We do not send through the WhatsApp API. We build a wa.me deep link with the
 * message prefilled, and Rob presses send in his own WhatsApp.
 */

/**
 * Digits-only international number for wa.me, or null when it cannot be read.
 * UK numbers typed as 07..., +44 7..., 0044 7... or 44 7... all become 447...
 * Other countries must be typed with + or 00 and their country code.
 */
export function waNumber(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  let digits = trimmed.replace(/[^\d]/g, '')
  if (!digits) return null
  if (trimmed.startsWith('+')) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2)
  } else if (digits.startsWith('0')) {
    digits = `44${digits.slice(1)}`
  }
  // UK numbers sometimes keep the trunk zero after the country code: +44 (0)7...
  if (digits.startsWith('440')) digits = `44${digits.slice(3)}`
  if (digits.length < 8 || digits.length > 15) return null
  return digits
}

export function whatsappMessage(input: { recipientName: string | null; title: string; fromName: string; url: string; dueDate?: string | null }): string {
  const first = input.recipientName?.trim().split(/\s+/)[0]
  const sender = input.fromName.trim().split(/\s+/)[0] || 'Rob'
  const due = input.dueDate ? ` It would help to have it back by ${formatDue(input.dueDate)}.` : ''
  return [
    `Hi${first ? ` ${first}` : ''}, it's ${sender} from Trailhead.`,
    `Here's the link for ${input.title}. It saves as you go, so you can do a bit at a time and come back to it.${due}`,
    input.url,
    `Any questions, just reply here. Thanks, ${sender}`,
  ].join('\n\n')
}

function formatDue(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
}

/** wa.me link. With no usable number WhatsApp asks Rob to pick the chat. */
export function whatsappUrl(phone: string | null | undefined, text: string): string {
  const number = waNumber(phone)
  return `https://wa.me/${number ?? ''}?text=${encodeURIComponent(text)}`
}
