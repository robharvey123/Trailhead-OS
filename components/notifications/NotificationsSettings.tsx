'use client'

import { useEffect, useState } from 'react'
import { isSubscribed, pushSupported, subscribeToPush, unsubscribeFromPush } from '@/lib/push/client'
import { updateNotificationSetting } from '@/app/(os)/settings/notifications/actions'
import { EMAIL_SETTINGS, PUSH_CATEGORIES, type NotificationKey, type NotificationSettings } from '@/lib/push/categories'

type PermState = 'unsupported' | 'default' | 'granted' | 'denied'
type Row = { key: NotificationKey; label: string; hint: string }

export default function NotificationsSettings({
  initialSettings,
  isAdmin,
}: {
  initialSettings: NotificationSettings
  /** Owners and admins see the business alerts; seats only see their own. */
  isAdmin: boolean
}) {
  const [perm, setPerm] = useState<PermState>('default')
  const [subscribed, setSubscribed] = useState(false)
  const [settings, setSettings] = useState<NotificationSettings>(initialSettings)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    // Browser-only reads (permission + existing subscription) — done in a closure
    // so this isn't a synchronous setState in the effect body.
    void (async () => {
      if (!pushSupported()) { if (active) setPerm('unsupported'); return }
      const sub = await isSubscribed()
      if (!active) return
      setPerm(Notification.permission as PermState)
      setSubscribed(sub)
    })()
    return () => { active = false }
  }, [])

  async function enable() {
    setBusy(true); setError('')
    const sub = await subscribeToPush()
    setPerm(Notification.permission as PermState)
    if (sub) setSubscribed(true)
    else if (Notification.permission !== 'denied') setError('Could not enable notifications.')
    setBusy(false)
  }

  async function disable() {
    setBusy(true); setError('')
    await unsubscribeFromPush()
    setSubscribed(false)
    setBusy(false)
  }

  const pushRows: Row[] = PUSH_CATEGORIES.filter((c) => isAdmin || !c.adminOnly)
  const emailRows: Row[] = EMAIL_SETTINGS.filter((c) => isAdmin || !c.adminOnly)

  async function toggle(key: NotificationKey) {
    const next = !settings[key]
    setSettings((s) => ({ ...s, [key]: next }))
    const res = await updateNotificationSetting(key, next)
    if (res.error) {
      setSettings((s) => ({ ...s, [key]: !next })) // revert
      setError(res.error)
    }
  }

  const pill =
    perm === 'unsupported' ? { text: 'Not supported', tone: 'status-grey' }
    : perm === 'denied' ? { text: 'Blocked', tone: 'status-red' }
    : subscribed && perm === 'granted' ? { text: 'Enabled', tone: 'status-green' }
    : { text: 'Disabled', tone: 'status-grey' }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className={`status-badge no-dot ${pill.tone}`}>{pill.text} on this device</span>
        {perm === 'unsupported' || perm === 'denied' ? null : subscribed ? (
          <button className="btn btn-ghost btn-sm" onClick={disable} disabled={busy}>
            Turn off on this device
          </button>
        ) : (
          <button className="btn btn-primary btn-sm" onClick={enable} disabled={busy}>
            {busy ? 'Turning on…' : 'Turn on for this device'}
          </button>
        )}
      </div>

      {perm === 'unsupported' ? (
        <p className="m-0 text-sm text-[var(--text-2)]">
          This browser doesn’t support web push. Try Chrome, Edge, Firefox, or Safari 16.4+ (add to Home Screen on iOS).
        </p>
      ) : perm === 'denied' ? (
        <p className="m-0 text-sm text-[var(--text-2)]">
          Notifications are blocked. Reset the permission for this site in your browser settings, then reload.
        </p>
      ) : null}

      {error ? <p className="m-0 text-xs text-[var(--red-strong)]">{error}</p> : null}

      <ToggleGroup title="Push me about" rows={pushRows} settings={settings} onToggle={toggle} />
      {emailRows.length > 0 ? <ToggleGroup title="Email" rows={emailRows} settings={settings} onToggle={toggle} /> : null}
      <p className="m-0 text-xs text-[var(--text-3)]">
        Saved as you tap. Applies to every device you have turned on. In-app bell notices are not affected.
      </p>
    </div>
  )
}

function ToggleGroup({
  title,
  rows,
  settings,
  onToggle,
}: {
  title: string
  rows: Row[]
  settings: NotificationSettings
  onToggle: (key: NotificationKey) => void
}) {
  return (
    <div className="border-t border-[var(--border)] pt-4">
      <p className="os-label m-0 mb-1">{title}</p>
      <ul className="m-0 list-none p-0">
        {rows.map((r) => {
          const on = settings[r.key]
          const id = `notify-${r.key}`
          return (
            <li key={r.key} className="flex items-center justify-between gap-4 border-b border-[var(--border)] py-3 last:border-b-0">
              <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-[var(--text)]">{r.label}</span>
                <span className="mt-0.5 block text-xs text-[var(--text-3)]">{r.hint}</span>
              </label>
              <button
                id={id}
                type="button"
                role="switch"
                aria-checked={on}
                onClick={() => onToggle(r.key)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${on ? 'bg-[var(--accent)]' : 'bg-[var(--surface-2)] ring-1 ring-inset ring-[var(--border)]'}`}
              >
                <span className="sr-only">{on ? 'On' : 'Off'}</span>
                <span
                  aria-hidden="true"
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${on ? 'translate-x-[22px]' : 'translate-x-0.5'}`}
                />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
