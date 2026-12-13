import { describe, expect, it } from 'vitest'
import { NOTIFICATION_DEFAULTS, resolveNotificationSettings, wantsPush } from './categories'

describe('notification settings', () => {
  it('turns new-email push off by default and everything else on', () => {
    expect(NOTIFICATION_DEFAULTS.push_new_email).toBe(false)
    expect(NOTIFICATION_DEFAULTS.push_reminders).toBe(true)
    expect(NOTIFICATION_DEFAULTS.push_payments).toBe(true)
    expect(NOTIFICATION_DEFAULTS.push_invoices).toBe(true)
    expect(NOTIFICATION_DEFAULTS.email_reminders).toBe(true)
  })

  it('falls back to the defaults for missing keys', () => {
    expect(wantsPush(null, 'push_new_email')).toBe(false)
    expect(wantsPush({}, 'push_payments')).toBe(true)
    expect(wantsPush({ push_reminders: true }, 'push_quotes')).toBe(true)
  })

  it('honours stored choices both ways', () => {
    expect(wantsPush({ push_new_email: true }, 'push_new_email')).toBe(true)
    expect(wantsPush({ push_reminders: false }, 'push_reminders')).toBe(false)
  })

  it('ignores retired keys and non-boolean values', () => {
    const s = resolveNotificationSettings({ push_mention: true, push_growth: 'no', push_invoices: false })
    expect(s).not.toHaveProperty('push_mention')
    expect(s.push_growth).toBe(true)
    expect(s.push_invoices).toBe(false)
  })
})
