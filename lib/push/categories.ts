/**
 * Every kind of push notification the OS sends, with its default. One list so
 * the dispatcher, the Settings page and the save action can never disagree.
 *
 * A user's choices live in profiles.notification_settings (jsonb). A key that
 * is missing there falls back to the default here, so adding a category never
 * needs SQL. Bell notices in the app are not affected by any of this.
 */

export const PUSH_CATEGORIES = [
  {
    key: 'push_leads',
    label: 'New enquiries',
    hint: 'Someone fills in a form on Engineer OS, MVP Cricket or MVP Golf, or a lead is handed to you.',
    defaultOn: true,
    adminOnly: false,
  },
  {
    key: 'push_reminders',
    label: 'Follow-up reminders',
    hint: 'When a reminder you set comes due.',
    defaultOn: true,
    adminOnly: false,
  },
  {
    key: 'push_day_plan',
    label: 'My day',
    hint: 'The morning plan, changes when a meeting moves, and the end-of-day wrap-up.',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_bookings',
    label: 'Bookings',
    hint: 'Someone books, moves or cancels a call on your booking page.',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_task_assigned',
    label: 'Tasks assigned to me',
    hint: 'When someone else gives you a task.',
    defaultOn: true,
    adminOnly: false,
  },
  {
    key: 'push_payments',
    label: 'Payments received',
    hint: 'An invoice is paid, and Direct Debits set up, stopped or failed.',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_invoices',
    label: 'Invoice activity',
    hint: 'A client opens an invoice, or a retainer invoice is waiting to send.',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_quotes',
    label: 'Proposal activity',
    hint: 'A client opens, asks about, accepts or declines a proposal.',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_growth',
    label: 'Growth',
    hint: 'An article draft is ready, or a backlink is won.',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_whatsapp',
    label: 'WhatsApp messages',
    hint: 'A contact, or a group with a contact in it, messages you on WhatsApp.',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_linkedin',
    label: 'LinkedIn messages',
    hint: 'A contact messages you on LinkedIn (needs the LinkedIn bridge in Chrome).',
    defaultOn: true,
    adminOnly: true,
  },
  {
    key: 'push_email_opens',
    label: 'Email opened',
    hint: 'The first time someone opens an email you sent from the OS with tracking on.',
    defaultOn: true,
    adminOnly: false,
  },
  {
    key: 'push_new_email',
    label: 'New emails',
    hint: 'Every new message in the Inbox. Off by default, as it gets noisy.',
    defaultOn: false,
    adminOnly: true,
  },
] as const

export type PushCategory = (typeof PUSH_CATEGORIES)[number]['key']

/** Settings that are not push, kept in the same jsonb. */
export const EMAIL_SETTINGS = [
  {
    key: 'email_reminders',
    label: 'Email me follow-up reminders too',
    hint: 'A short email as well as the push.',
    defaultOn: true,
    adminOnly: false,
  },
  {
    key: 'email_day_plan',
    label: 'Email me the morning plan',
    hint: 'The day laid out in your inbox, as well as the push.',
    defaultOn: false,
    adminOnly: true,
  },
] as const

export type EmailSettingKey = (typeof EMAIL_SETTINGS)[number]['key']
export type NotificationKey = PushCategory | EmailSettingKey
export type NotificationSettings = Record<NotificationKey, boolean>

export const NOTIFICATION_DEFAULTS: NotificationSettings = Object.fromEntries(
  [...PUSH_CATEGORIES, ...EMAIL_SETTINGS].map((c) => [c.key, c.defaultOn])
) as NotificationSettings

export function isNotificationKey(key: string): key is NotificationKey {
  return Object.prototype.hasOwnProperty.call(NOTIFICATION_DEFAULTS, key)
}

/** Stored choices over the defaults. Unknown or non-boolean values are ignored. */
export function resolveNotificationSettings(stored: unknown): NotificationSettings {
  const out: NotificationSettings = { ...NOTIFICATION_DEFAULTS }
  if (stored && typeof stored === 'object') {
    for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
      if (isNotificationKey(k) && typeof v === 'boolean') out[k] = v
    }
  }
  return out
}

/** Does this user want this push? */
export function wantsPush(stored: unknown, category: PushCategory): boolean {
  return resolveNotificationSettings(stored)[category]
}
