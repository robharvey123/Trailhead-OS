'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  IconDashboard, IconCalendar, IconTasks, IconInbox,
  IconEngagements, IconProjects, IconTimesheet, IconAccounts, IconContacts,
  IconOutreach, IconEnquiries, IconQuotes, IconRfi,
  IconInvoicing, IconExpenses, IconGrowth, IconReport,
  IconSettings, IconSignOut, IconBuild, IconPersonal,
  IconMeetings, IconMyDay, IconAgents,
} from '@/components/os/nav-icons'
import TrailheadLogo from '@/components/brand/TrailheadLogo'
import { MAIL_UNREAD_EVENT, type MailUnreadEventDetail } from '@/lib/mail/unread-count'

const ICON_CLASS = 'h-[18px] w-[18px] shrink-0'

interface SidebarProps {
  newEnquiryCount: number | null
  activeQuoteCount: number | null
  unreadTaskCount?: number | null
  unreadMailCount?: number | null
  newLeadCount?: number | null
  pendingAgentApprovals?: number | null
  isOwner?: boolean
  collapsed?: boolean
  onToggle?: () => void
}

/** Shared focus ring. --focus is blue bright on navy (blue ink is only 3.01:1 there). */
const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Count badge on a nav row. Two kinds only: `unread` (mail) is a
 * filled brand-blue badge with navy type; everything else is a neutral count.
 * `null` means the count query failed and is rendered as a warning, never as 0.
 */
function CountBadge({
  value,
  label,
  unread,
  compact,
}: {
  value: number | null | undefined
  label: string
  unread?: boolean
  compact?: boolean
}) {
  const shape = compact
    ? 'absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center px-1 text-[9px] font-bold'
    : 'px-2 py-0.5 text-[11px] font-semibold'

  if (value === null) {
    return (
      <span
        className={`rounded-pill bg-[var(--text-3)] text-[var(--navy)] ${shape}`}
        aria-label={`${label} count unavailable`}
        title="Couldn't load this count. The underlying query failed."
      >
        <span aria-hidden="true">!</span>
      </span>
    )
  }

  if (typeof value !== 'number' || value <= 0) return null

  const tone = unread
    ? 'bg-[var(--blue)] text-[var(--navy)]'
    : compact
      ? 'bg-[var(--text-3)] text-[var(--navy)]'
      : 'bg-[var(--surface-3)] text-[var(--text)]'

  return (
    <span className={`rounded-pill ${tone} ${shape}`} aria-label={unread ? `${value} unread` : `${value} ${label.toLowerCase()}`}>
      <span aria-hidden="true">{value}</span>
    </span>
  )
}

function NavLink({
  href,
  label,
  active,
  onClick,
  dotColour,
  icon,
  badge,
  unread,
  collapsed,
}: {
  href: string
  label: string
  active: boolean
  onClick?: () => void
  dotColour?: string
  icon?: ReactNode
  /** `null` means the count query failed. Rendered as a warning, never as 0. */
  badge?: number | null
  /** True for unread mail: the only filled badge. */
  unread?: boolean
  collapsed?: boolean
}) {
  // Active row: blue-tinted ground, white type, blue-bright icon and a 3px
  // brand-blue bar on the left edge.
  const state = active
    ? 'bg-[var(--accent-dim)] text-[var(--text)] before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-pill before:bg-[var(--blue)]'
    : 'text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
  const iconTone = active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-3)] group-hover:text-[var(--text)]'

  if (collapsed) {
    return (
      <Link
        href={href}
        onClick={onClick}
        title={label}
        aria-current={active ? 'page' : undefined}
        className={`group relative flex h-9 w-9 items-center justify-center rounded-card transition ${state} ${FOCUS_RING}`}
      >
        {icon ? (
          <span className={`flex items-center justify-center ${iconTone}`}>{icon}</span>
        ) : dotColour ? (
          <span className={`h-2.5 w-2.5 rounded-pill ${dotColour}`} />
        ) : (
          <span className="text-xs font-semibold">{label.charAt(0)}</span>
        )}
        <CountBadge value={badge} label={label} unread={unread} compact />
      </Link>
    )
  }

  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`group relative flex items-center justify-between gap-3 rounded-card px-3 py-2 text-sm transition ${
        active ? 'font-medium' : ''
      } ${state} ${FOCUS_RING}`}
    >
      <span className="flex min-w-0 items-center gap-3">
        {icon ? (
          <span className={`flex items-center justify-center ${iconTone}`}>{icon}</span>
        ) : dotColour ? (
          <span className={`h-2.5 w-2.5 rounded-pill ${dotColour}`} />
        ) : null}
        <span className="truncate">{label}</span>
      </span>
      <span className="flex items-center gap-1.5">
        <CountBadge value={badge} label={label} unread={unread} />
      </span>
    </Link>
  )
}

function CollapseToggle({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`flex h-7 w-7 items-center justify-center rounded-control text-[var(--text-3)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] ${FOCUS_RING}`}
      aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      aria-expanded={!collapsed}
      title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`transition-transform duration-300 ${collapsed ? 'rotate-180' : ''}`}
      >
        <path d="M15 18l-6-6 6-6" />
      </svg>
    </button>
  )
}

type BadgeKey = 'enquiries' | 'quotes' | 'tasks' | 'mail' | 'leads' | 'agents'
type NavItem = {
  href: string
  label: string
  icon: ReactNode
  match: (p: string) => boolean
  badgeKey?: BadgeKey
}
type NavGroup = { header?: string; items: NavItem[] }

// Nine sections, in the order the day runs: today, selling, delivery, billing,
// reports. Blog, Discovery form and the sales seat live in the command palette (⌘K).
// Reorder here, the render is generic.
const NAV_GROUPS: NavGroup[] = [
  {
    header: 'Today',
    items: [
      { href: '/agents/command', label: 'Command centre', icon: <IconAgents className={ICON_CLASS} />, match: (p) => p === '/agents/command' },
      { href: '/today', label: 'My day', icon: <IconMyDay className={ICON_CLASS} />, match: (p) => p === '/today' },
      { href: '/dashboard', label: 'Dashboard', icon: <IconDashboard className={ICON_CLASS} />, match: (p) => p === '/dashboard' },
      { href: '/calendar', label: 'Calendar', icon: <IconCalendar className={ICON_CLASS} />, match: (p) => p === '/calendar' },
      { href: '/inbox', label: 'Inbox', icon: <IconInbox className={ICON_CLASS} />, match: (p) => p.startsWith('/inbox'), badgeKey: 'mail' },
    ],
  },
  {
    header: 'Sell',
    items: [
      { href: '/outreach/calls', label: 'Call queue', icon: <IconTasks className={ICON_CLASS} />, match: (p) => p === '/outreach/calls' || p.startsWith('/sales') },
      { href: '/outreach', label: 'Outreach', icon: <IconOutreach className={ICON_CLASS} />, match: (p) => p.startsWith('/outreach') && p !== '/outreach/calls' },
      { href: '/crm/leads', label: 'Leads', icon: <IconContacts className={ICON_CLASS} />, match: (p) => p.startsWith('/crm/leads'), badgeKey: 'leads' },
      { href: '/enquiries', label: 'Enquiries', icon: <IconEnquiries className={ICON_CLASS} />, match: (p) => p.startsWith('/enquiries'), badgeKey: 'enquiries' },
      { href: '/crm/accounts', label: 'Accounts', icon: <IconAccounts className={ICON_CLASS} />, match: (p) => p.startsWith('/crm/accounts') },
      { href: '/crm/contacts', label: 'Contacts', icon: <IconContacts className={ICON_CLASS} />, match: (p) => p.startsWith('/crm/contacts') },
    ],
  },
  {
    header: 'Work',
    items: [
      { href: '/engagements', label: 'Engagements', icon: <IconEngagements className={ICON_CLASS} />, match: (p) => p.startsWith('/engagements') && !/^\/engagements\/[^/]+\/reports/.test(p) },
      { href: '/projects', label: 'Projects', icon: <IconProjects className={ICON_CLASS} />, match: (p) => p === '/projects' || p.startsWith('/projects/') },
      { href: '/rfi', label: 'Information Requests', icon: <IconRfi className={ICON_CLASS} />, match: (p) => p === '/rfi' || p.startsWith('/rfi/') },
      { href: '/tasks', label: 'Tasks', icon: <IconTasks className={ICON_CLASS} />, match: (p) => p === '/tasks' || p.startsWith('/my-work/'), badgeKey: 'tasks' },
      { href: '/crm/meetings', label: 'Meetings', icon: <IconMeetings className={ICON_CLASS} />, match: (p) => p.startsWith('/crm/meetings') },
      { href: '/agents', label: 'Agents', icon: <IconAgents className={ICON_CLASS} />, match: (p) => p === '/agents' || (p.startsWith('/agents/') && p !== '/agents/command'), badgeKey: 'agents' },
    ],
  },
  {
    header: 'Billing',
    items: [
      { href: '/quotes', label: 'Quotes', icon: <IconQuotes className={ICON_CLASS} />, match: (p) => p.startsWith('/quotes'), badgeKey: 'quotes' },
      { href: '/contracts', label: 'Contracts', icon: <IconRfi className={ICON_CLASS} />, match: (p) => p.startsWith('/contracts') },
      { href: '/invoicing', label: 'Invoices', icon: <IconInvoicing className={ICON_CLASS} />, match: (p) => p.startsWith('/invoicing') },
      { href: '/retainers', label: 'Retainers', icon: <IconInvoicing className={ICON_CLASS} />, match: (p) => p.startsWith('/retainers') },
      { href: '/expenses', label: 'Expenses', icon: <IconExpenses className={ICON_CLASS} />, match: (p) => p.startsWith('/expenses') },
      { href: '/timesheet', label: 'Timesheet', icon: <IconTimesheet className={ICON_CLASS} />, match: (p) => p.startsWith('/timesheet') },
    ],
  },
  {
    header: 'Reports',
    items: [
      { href: '/books', label: 'Books', icon: <IconExpenses className={ICON_CLASS} />, match: (p) => p.startsWith('/books') },
      { href: '/reports/clients', label: 'Client reports', icon: <IconReport className={ICON_CLASS} />, match: (p) => p.startsWith('/reports/clients') || /^\/engagements\/[^/]+\/reports/.test(p) },
      { href: '/reports/weekly', label: 'Weekly hours', icon: <IconTimesheet className={ICON_CLASS} />, match: (p) => p.startsWith('/reports') && !p.startsWith('/reports/clients') },
      { href: '/growth/search', label: 'Growth', icon: <IconGrowth className={ICON_CLASS} />, match: (p) => p.startsWith('/growth') },
    ],
  },
]

/**
 * The Inbox badge is first rendered by the OS layout, which Next keeps across
 * client navigations, so on its own it goes stale the moment mail is read,
 * trashed or reconciled. Keep it live: take the Inbox page's own count when it
 * broadcasts one, and re-ask the server on navigation and on tab focus.
 */
function useLiveUnreadMail(initial: number | null | undefined, pathname: string) {
  const [count, setCount] = useState(initial)
  // A fresh server render (router.refresh, full load) wins over the live value.
  const [seen, setSeen] = useState(initial)
  if (seen !== initial) {
    setSeen(initial)
    setCount(initial)
  }

  useEffect(() => {
    function onCount(e: Event) {
      const detail = (e as CustomEvent<MailUnreadEventDetail>).detail
      if (detail && typeof detail.count === 'number') setCount(detail.count)
    }
    window.addEventListener(MAIL_UNREAD_EVENT, onCount)
    return () => window.removeEventListener(MAIL_UNREAD_EVENT, onCount)
  }, [])

  useEffect(() => {
    let cancelled = false
    async function refresh() {
      try {
        const res = await fetch('/api/inbox/unread-count', { cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json()) as { count?: number }
        if (!cancelled && typeof body.count === 'number') setCount(body.count)
      } catch {
        // Keep the last known number; the next navigation or focus retries.
      }
    }
    // The Inbox page broadcasts its own count, which is fresher than a query.
    if (!pathname.startsWith('/inbox')) void refresh()
    function onVisible() {
      if (document.visibilityState === 'visible' && !window.location.pathname.startsWith('/inbox')) void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [pathname])

  return count
}

export default function Sidebar({
  newEnquiryCount,
  activeQuoteCount,
  unreadTaskCount = 0,
  unreadMailCount = 0,
  newLeadCount = 0,
  pendingAgentApprovals = 0,
  isOwner = false,
  collapsed = false,
  onToggle,
}: SidebarProps) {
  const pathname = usePathname()
  const liveMail = useLiveUnreadMail(unreadMailCount, pathname)
  const badgeValues: Record<BadgeKey, number | null | undefined> = {
    enquiries: newEnquiryCount,
    quotes: activeQuoteCount,
    tasks: unreadTaskCount,
    mail: liveMail,
    leads: newLeadCount,
    agents: pendingAgentApprovals,
  }
  const router = useRouter()
  const supabase = createClient()
  const [mobileOpen, setMobileOpen] = useState(false)
  const mobileNavId = useId()
  const [signingOut, setSigningOut] = useState(false)

  async function handleSignOut() {
    setSigningOut(true)
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  const panel = (
    <aside
      // Width comes from --os-sidebar-w on the shell root, and is not
      // transitioned: see the `.os-shell` block in globals.css.
      // `th-dark` remaps the working tokens for the navy ground, so nothing in
      // here names a light or dark colour directly.
      className="th-dark os-sidebar-panel pointer-events-auto flex h-screen flex-col overflow-hidden border-r border-[var(--border)] bg-[linear-gradient(180deg,var(--navy),var(--navy-deep))]"
    >
      <div className={`flex flex-shrink-0 items-center ${collapsed ? 'justify-center px-2 pb-2 pt-4' : 'justify-between px-5 pb-4 pt-5'}`}>
        <Link
          href="/dashboard"
          onClick={() => setMobileOpen(false)}
          aria-label="Trailhead Holdings: dashboard"
          title={collapsed ? 'Dashboard' : undefined}
          className={`rounded-control ${FOCUS_RING}`}
        >
          <TrailheadLogo variant="reverse" markOnly={collapsed} size={collapsed ? 28 : 34} />
        </Link>
        {onToggle && !collapsed ? (
          <div className="ml-2 flex-shrink-0">
            <CollapseToggle collapsed={collapsed} onToggle={onToggle} />
          </div>
        ) : null}
      </div>

      {onToggle && collapsed ? (
        <div className="flex justify-center pb-1">
          <CollapseToggle collapsed={collapsed} onToggle={onToggle} />
        </div>
      ) : null}

      <nav aria-label="Primary" className={`flex-1 overflow-y-auto py-2 ${collapsed ? 'px-1.5' : 'px-3'}`}>
        <div className={`pb-6 ${collapsed ? 'flex flex-col items-center space-y-2' : 'space-y-5'}`}>
          {NAV_GROUPS.map((group, gi) => (
            <div key={group.header ?? gi} className={collapsed ? 'flex flex-col items-center' : ''}>
              {!collapsed && group.header ? (
                <p className="os-label px-3">{group.header}</p>
              ) : null}
              {collapsed && gi > 0 ? <div className="my-1 h-px w-6 bg-[var(--border-light)]" /> : null}
              <div
                className={
                  collapsed
                    ? 'flex flex-col items-center space-y-1'
                    : `${group.header ? 'mt-2 ' : ''}space-y-0.5`
                }
              >
                {group.items.map((item) => (
                  <NavLink
                    key={item.href}
                    href={item.href}
                    label={item.label}
                    icon={item.icon}
                    active={item.match(pathname)}
                    onClick={() => setMobileOpen(false)}
                    collapsed={collapsed}
                    badge={item.badgeKey ? badgeValues[item.badgeKey] : undefined}
                    unread={item.badgeKey === 'mail'}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </nav>

      <div className={`flex-shrink-0 space-y-1 border-t border-[var(--border)] ${collapsed ? 'p-2' : 'p-3'}`}>
        {isOwner ? (
          <NavLink
            href="/personal"
            label="Personal"
            icon={<IconPersonal className={ICON_CLASS} />}
            active={pathname.startsWith('/personal')}
            onClick={() => setMobileOpen(false)}
            collapsed={collapsed}
          />
        ) : null}
        {isOwner ? (
          <NavLink
            href="/build"
            label="Build"
            icon={<IconBuild className={ICON_CLASS} />}
            active={pathname.startsWith('/build')}
            onClick={() => setMobileOpen(false)}
            collapsed={collapsed}
          />
        ) : null}
        <NavLink
          href="/settings"
          label="Settings"
          icon={<IconSettings className={ICON_CLASS} />}
          active={pathname.startsWith('/settings')}
          onClick={() => setMobileOpen(false)}
          collapsed={collapsed}
        />
        {collapsed ? (
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            aria-label="Sign out"
            title="Sign out"
            className={`mx-auto flex h-9 w-9 items-center justify-center rounded-card text-[var(--text-3)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-60 ${FOCUS_RING}`}
          >
            <IconSignOut className={ICON_CLASS} />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className={`group flex w-full items-center gap-3 rounded-card px-3 py-2 text-sm text-[var(--text-2)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-60 ${FOCUS_RING}`}
          >
            <span className="flex items-center justify-center text-[var(--text-3)] group-hover:text-[var(--text)]">
              <IconSignOut className={ICON_CLASS} />
            </span>
            {signingOut ? 'Signing out...' : 'Sign out'}
          </button>
        )}
      </div>
    </aside>
  )

  return (
    <>
      {/* The wrapper carries md:hidden: `.btn` sets its own display. It sits
          inside the topbar's row (Topbar leaves room for it below md), so a
          phone does not lose a whole extra header band to one button. */}
      <div className="fixed left-3 top-1 z-40 md:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-expanded={mobileOpen}
          aria-controls={mobileNavId}
          className="btn btn-ghost btn-sm"
        >
          Menu
        </button>
      </div>

      <div
        className="os-sidebar-rail hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:block md:overflow-hidden"
      >
        {panel}
      </div>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-[var(--navy)]/45"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          />
          <div id={mobileNavId} className="relative h-full max-w-[18rem]">{panel}</div>
        </div>
      ) : null}
    </>
  )
}
