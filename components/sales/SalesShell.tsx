'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import TrailheadLogo from '@/components/brand/TrailheadLogo'
import PhoneCallProvider from '@/components/calls/PhoneCallProvider'
import {
  IconContacts,
  IconDashboard,
  IconOutreach,
  IconPhone,
  IconProjects,
  IconSettings,
  IconSignOut,
  IconTasks,
  IconInbox,
  IconCalendar,
  IconMeetings,
} from '@/components/os/nav-icons'

const ICON = 'h-[18px] w-[18px] shrink-0'
const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

type Item = { href: string; label: string; short: string; icon: ReactNode }

/** Every seat page in nav order. The layout passes the ones this person may use. */
const ITEMS: Item[] = [
  { href: '/sales/dashboard', label: 'Today', short: 'Today', icon: <IconDashboard className={ICON} /> },
  { href: '/sales/inbox', label: 'Inbox', short: 'Inbox', icon: <IconInbox className={ICON} /> },
  { href: '/sales/calendar', label: 'Calendar', short: 'Calendar', icon: <IconCalendar className={ICON} /> },
  { href: '/sales/queue', label: 'Call queue', short: 'Queue', icon: <IconPhone className={ICON} /> },
  { href: '/sales/pipeline', label: 'Pipeline', short: 'Pipeline', icon: <IconProjects className={ICON} /> },
  { href: '/sales/contacts', label: 'Contacts', short: 'Contacts', icon: <IconContacts className={ICON} /> },
  { href: '/sales/leads', label: 'Leads', short: 'Leads', icon: <IconInbox className={ICON} /> },
  { href: '/sales/tasks', label: 'My tasks', short: 'Tasks', icon: <IconTasks className={ICON} /> },
  { href: '/sales/outreach', label: 'Outreach', short: 'Outreach', icon: <IconOutreach className={ICON} /> },
  { href: '/sales/projects', label: 'Projects', short: 'Projects', icon: <IconProjects className={ICON} /> },
  { href: '/sales/meetings', label: 'Meetings', short: 'Meetings', icon: <IconMeetings className={ICON} /> },
]

function initials(name: string | null) {
  return (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '·'
}

/**
 * Shell for seats (Sales Lead, Team member): the OS sidebar look with only the
 * areas switched on for this person, and a bottom tab bar on phones. It loads
 * none of the OS badge counts and links nowhere outside /sales. Owners and
 * admins previewing it get a "Back to OS" link.
 */
export default function SalesShell({
  displayName,
  roleLabel,
  isOwnerView,
  allowedHrefs,
  children,
}: {
  displayName: string | null
  roleLabel: string
  isOwnerView: boolean
  /** Nav links this person may use (from their module switches). */
  allowedHrefs: string[]
  children: ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [signingOut, setSigningOut] = useState(false)
  const items = ITEMS.filter((i) => allowedHrefs.includes(i.href))
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`)

  async function signOut() {
    setSigningOut(true)
    await createClient().auth.signOut()
    router.replace('/login')
  }

  return (
    <div className="sales-shell min-h-screen bg-[var(--surface)] text-[color:var(--text)]">
    <PhoneCallProvider>
      <aside className="th-dark fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-[var(--border)] bg-[linear-gradient(180deg,var(--navy),var(--navy-deep))] md:flex">
        <div className="px-5 pb-4 pt-5">
          <Link href="/sales/dashboard" aria-label="Trailhead: today" className={`inline-block rounded-control ${FOCUS_RING}`}>
            <TrailheadLogo variant="reverse" size={34} />
          </Link>
        </div>
        <nav aria-label="Primary" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
          {items.map((item) => {
            const active = isActive(item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`group relative flex items-center gap-3 rounded-card px-3 py-2 text-sm transition ${FOCUS_RING} ${
                  active
                    ? 'bg-[var(--accent-dim)] font-medium text-[var(--text)] before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-pill before:bg-[var(--blue)]'
                    : 'text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                }`}
              >
                <span className={active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-3)] group-hover:text-[var(--text)]'}>{item.icon}</span>
                {item.label}
              </Link>
            )
          })}
        </nav>
        <div className="space-y-1 border-t border-[var(--border)] p-3">
          {isOwnerView ? (
            <Link href="/dashboard" className={`flex items-center gap-3 rounded-card px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] ${FOCUS_RING}`}>
              <span className="text-[var(--text-3)]"><IconDashboard className={ICON} /></span>
              Back to OS
            </Link>
          ) : null}
          <Link
            href="/sales/settings"
            aria-current={isActive('/sales/settings') ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-card px-3 py-2 text-sm ${FOCUS_RING} ${
              isActive('/sales/settings') ? 'bg-[var(--accent-dim)] text-[var(--text)]' : 'text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
            }`}
          >
            <span className="text-[var(--text-3)]"><IconSettings className={ICON} /></span>
            Settings
          </Link>
          <div className="flex items-center gap-3 px-3 py-2">
            <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-pill bg-[var(--surface-2)] text-xs font-semibold text-[var(--accent-strong)]">
              {initials(displayName)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-[var(--text)]">{displayName ?? 'Signed in'}</span>
              <span className="block text-xs text-[var(--text-3)]">{roleLabel}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={signOut}
            disabled={signingOut}
            className={`flex w-full items-center gap-3 rounded-card px-3 py-2 text-sm text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-60 ${FOCUS_RING}`}
          >
            <span className="text-[var(--text-3)]"><IconSignOut className={ICON} /></span>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </aside>

      {/* Phones: a navy top bar and a bottom tab bar. */}
      <header className="th-dark sticky top-0 z-20 flex items-center justify-between bg-[var(--navy)] px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:hidden">
        <Link href="/sales/dashboard" aria-label="Trailhead: today">
          <TrailheadLogo variant="reverse" size={26} />
        </Link>
        <Link href="/sales/settings" aria-label="Settings" className="flex h-8 w-8 items-center justify-center rounded-pill bg-[var(--surface-2)] text-xs font-semibold text-[var(--accent-strong)]">
          {initials(displayName)}
        </Link>
      </header>

      <main className="px-4 pb-24 pt-5 md:ml-64 md:px-8 md:pb-10 md:pt-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>

      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-[var(--border)] bg-[var(--bg)] pb-[env(safe-area-inset-bottom)] md:hidden">
        {items.slice(0, 5).map((item) => {
          const active = isActive(item.href)
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-1 flex-col items-center gap-1 py-2 text-[11px] ${active ? 'font-semibold text-[color:var(--accent-strong)]' : 'text-[color:var(--text-3)]'}`}
            >
              {item.icon}
              {item.short}
            </Link>
          )
        })}
      </nav>
    </PhoneCallProvider>
    </div>
  )
}
