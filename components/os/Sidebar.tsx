'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  IconDashboard, IconCalendar, IconTasks, IconMessages, IconInbox,
  IconEngagements, IconProjects, IconTimesheet, IconAccounts, IconContacts,
  IconMeetings, IconDeals, IconOutreach, IconEnquiries, IconQuotes,
  IconInvoicing, IconExpenses, IconAnalytics, IconGrowth, IconReport, IconBlog,
  IconDiscovery, IconSettings, IconSignOut,
} from '@/components/os/nav-icons'
import TrailheadLogo from '@/components/brand/TrailheadLogo'
import { useNavPrefs } from '@/components/os/nav-prefs'
import type { UserRole } from '@/lib/types'

const ICON_CLASS = 'h-[18px] w-[18px] shrink-0'

interface SidebarProps {
  newEnquiryCount: number | null
  activeQuoteCount: number | null
  unreadTaskCount?: number | null
  unreadMailCount?: number | null
  unreadMessageCount?: number | null
  unreadMentionsCount?: number | null
  collapsed?: boolean
  onToggle?: () => void
  /** Namespaces per-user preferences (pins, collapsed groups) in localStorage. */
  userId?: string
  /** Hides destinations the role cannot open. */
  role?: UserRole | null
}

/** Shared focus ring. --focus is blue bright on navy (blue ink is only 3.01:1 there). */
const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * Count badge on a nav row. Two kinds only: `unread` (mail and messages) is a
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
  mentionBadge,
  collapsed,
  pin,
}: {
  href: string
  label: string
  active: boolean
  onClick?: () => void
  dotColour?: string
  icon?: ReactNode
  /** `null` means the count query failed. Rendered as a warning, never as 0. */
  badge?: number | null
  /** True for unread mail and unread messages: the only filled badges. */
  unread?: boolean
  /** "@N" mentions count, additive to `badge`. A neutral count like the rest. */
  mentionBadge?: number | null
  collapsed?: boolean
  /** Adds the pin control beside the row. Left out in the icon rail and the footer. */
  pin?: { pinned: boolean; onToggle: () => void }
}) {
  // Active row: blue-tinted ground, white type, blue-bright icon and a 3px
  // brand-blue bar on the left edge.
  const state = active
    ? 'bg-[var(--accent-dim)] text-[var(--text)] before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-pill before:bg-[var(--blue)]'
    : 'text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
  const iconTone = active ? 'text-[var(--accent-strong)]' : 'text-[var(--text-3)] group-hover:text-[var(--text)]'
  const hasMentions = typeof mentionBadge === 'number' && mentionBadge > 0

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
        {hasMentions ? (
          <span
            className="absolute -left-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-pill bg-[var(--text-3)] px-1 text-[9px] font-bold text-[var(--navy)]"
            aria-label={`${mentionBadge} mention${mentionBadge === 1 ? '' : 's'}`}
          >
            <span aria-hidden="true">@{mentionBadge}</span>
          </span>
        ) : null}
        <CountBadge value={badge} label={label} unread={unread} compact />
      </Link>
    )
  }

  const link = (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`group relative flex items-center justify-between gap-3 rounded-card px-3 py-2 text-sm transition ${
        active ? 'font-medium' : ''
      } ${pin ? PIN_ROOM : ''} ${state} ${FOCUS_RING}`}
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
        {hasMentions ? (
          <span
            className="rounded-pill bg-[var(--surface-3)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text)]"
            aria-label={`${mentionBadge} mention${mentionBadge === 1 ? '' : 's'}`}
          >
            <span aria-hidden="true">@{mentionBadge}</span>
          </span>
        ) : null}
        <CountBadge value={badge} label={label} unread={unread} />
      </span>
    </Link>
  )

  if (!pin) return link

  // The pin is a sibling of the link, never a child: a button inside a link is
  // invalid and unreachable by keyboard. It shows on hover, when the row or the
  // pin itself has keyboard focus, and always where there is no hover (touch).
  return (
    <div className="group/row relative">
      {link}
      <button
        type="button"
        onClick={pin.onToggle}
        aria-label={`${pin.pinned ? 'Unpin' : 'Pin'} ${label}`}
        title={pin.pinned ? 'Unpin' : 'Pin to the top'}
        className={`absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-control text-[var(--text-3)] opacity-0 transition hover:bg-[var(--surface-3)] hover:text-[var(--text)] focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100 ${FOCUS_RING}`}
      >
        <IconPin filled={pin.pinned} />
      </button>
    </div>
  )
}

/** Room on the right of a row for the pin, taken only while the pin is showing. */
const PIN_ROOM = 'group-focus-within/row:pr-10 group-hover/row:pr-10 [@media(hover:none)]:pr-10'

function IconPin({ filled }: { filled: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-3.5 w-3.5"
    >
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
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

type BadgeKey = 'enquiries' | 'quotes' | 'tasks' | 'mail' | 'messages'
type NavItem = {
  href: string
  label: string
  icon: ReactNode
  match: (p: string) => boolean
  badgeKey?: BadgeKey
  mention?: boolean
  /** Shown only to roles that may open /sales. */
  salesOnly?: boolean
}
type NavGroup = {
  /** Stable key for the saved collapse state. Do not rename one without a reason. */
  id: string
  /** A group with no header is the top block: always open, never collapsible. */
  header?: string
  /** Closed until the user opens it. */
  defaultCollapsed?: boolean
  items: NavItem[]
}

// Grouped by "what am I doing": daily workspace first, then delivery (the where-are-we
// cluster), clients/CRM, money, insights, content. Reorder here: the render is generic.
// An item's href is also its key in the saved pins.
const NAV_GROUPS: NavGroup[] = [
  {
    id: 'top',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: <IconDashboard className={ICON_CLASS} />, match: (p) => p === '/dashboard' },
      { href: '/calendar', label: 'Calendar', icon: <IconCalendar className={ICON_CLASS} />, match: (p) => p === '/calendar' },
      { href: '/tasks', label: 'Tasks', icon: <IconTasks className={ICON_CLASS} />, match: (p) => p === '/tasks' || p.startsWith('/my-work/'), badgeKey: 'tasks' },
      { href: '/messages', label: 'Messages', icon: <IconMessages className={ICON_CLASS} />, match: (p) => p === '/messages' || p.startsWith('/messages/'), badgeKey: 'messages', mention: true },
      { href: '/inbox', label: 'Inbox', icon: <IconInbox className={ICON_CLASS} />, match: (p) => p.startsWith('/inbox'), badgeKey: 'mail' },
    ],
  },
  {
    id: 'delivery',
    header: 'Delivery',
    items: [
      { href: '/engagements', label: 'Engagements', icon: <IconEngagements className={ICON_CLASS} />, match: (p) => p.startsWith('/engagements') },
      { href: '/projects', label: 'Projects', icon: <IconProjects className={ICON_CLASS} />, match: (p) => p === '/projects' || p.startsWith('/projects/records') || p === '/projects/new' },
      { href: '/timesheet', label: 'Timesheet', icon: <IconTimesheet className={ICON_CLASS} />, match: (p) => p.startsWith('/timesheet') },
    ],
  },
  {
    id: 'clients',
    header: 'Clients',
    items: [
      { href: '/crm/accounts', label: 'Accounts', icon: <IconAccounts className={ICON_CLASS} />, match: (p) => p.startsWith('/crm/accounts') },
      { href: '/crm/contacts', label: 'Contacts', icon: <IconContacts className={ICON_CLASS} />, match: (p) => p.startsWith('/crm/contacts') },
      { href: '/crm/meetings', label: 'Meetings', icon: <IconMeetings className={ICON_CLASS} />, match: (p) => p.startsWith('/crm/meetings') },
      { href: '/deals', label: 'Deals', icon: <IconDeals className={ICON_CLASS} />, match: (p) => p.startsWith('/deals') },
      { href: '/outreach', label: 'Outreach', icon: <IconOutreach className={ICON_CLASS} />, match: (p) => p.startsWith('/outreach') },
      { href: '/sales/dashboard', label: 'Sales seat', icon: <IconContacts className={ICON_CLASS} />, match: (p) => p.startsWith('/sales'), salesOnly: true },
      { href: '/enquiries', label: 'Enquiries', icon: <IconEnquiries className={ICON_CLASS} />, match: (p) => p.startsWith('/enquiries'), badgeKey: 'enquiries' },
    ],
  },
  {
    id: 'commercial',
    header: 'Commercial',
    defaultCollapsed: true,
    items: [
      { href: '/quotes', label: 'Quotes', icon: <IconQuotes className={ICON_CLASS} />, match: (p) => p.startsWith('/quotes'), badgeKey: 'quotes' },
      { href: '/invoicing', label: 'Invoicing', icon: <IconInvoicing className={ICON_CLASS} />, match: (p) => p.startsWith('/invoicing') },
      { href: '/expenses', label: 'Expenses', icon: <IconExpenses className={ICON_CLASS} />, match: (p) => p.startsWith('/expenses') },
    ],
  },
  {
    id: 'insights',
    header: 'Insights',
    defaultCollapsed: true,
    items: [
      { href: '/analytics', label: 'Analytics', icon: <IconAnalytics className={ICON_CLASS} />, match: (p) => p.startsWith('/analytics') || p.startsWith('/workspaces') || p.startsWith('/workspace') },
      { href: '/growth', label: 'Growth', icon: <IconGrowth className={ICON_CLASS} />, match: (p) => p.startsWith('/growth') },
      { href: '/reports/weekly', label: 'Weekly Report', icon: <IconReport className={ICON_CLASS} />, match: (p) => p.startsWith('/reports') },
    ],
  },
  {
    id: 'content',
    header: 'Content',
    defaultCollapsed: true,
    items: [
      { href: '/blog', label: 'Blog', icon: <IconBlog className={ICON_CLASS} />, match: (p) => p === '/blog' || p.startsWith('/blog/') || p.startsWith('/os/blog') },
      { href: '/discovery?view=form', label: 'Discovery form', icon: <IconDiscovery className={ICON_CLASS} />, match: (p) => p.startsWith('/discovery') },
    ],
  },
]

/** Mirrors `roleCanUseSales` in lib/auth/roles.ts, which is server-only and cannot be imported here. */
function canUseSales(role: UserRole | null | undefined) {
  return role === 'owner' || role === 'admin' || role === 'sales'
}

function IconChevron({ open }: { open: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`ml-auto h-3.5 w-3.5 shrink-0 text-[var(--text-3)] transition-transform ${open ? 'rotate-90' : ''}`}
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  )
}

export default function Sidebar({
  newEnquiryCount,
  activeQuoteCount,
  unreadTaskCount = 0,
  unreadMailCount = 0,
  unreadMessageCount = 0,
  unreadMentionsCount = 0,
  collapsed = false,
  onToggle,
  userId,
  role,
}: SidebarProps) {
  const badgeValues: Record<BadgeKey, number | null | undefined> = {
    enquiries: newEnquiryCount,
    quotes: activeQuoteCount,
    tasks: unreadTaskCount,
    mail: unreadMailCount,
    messages: unreadMessageCount,
  }
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()
  const [mobileOpen, setMobileOpen] = useState(false)
  const navId = useId()
  const mobileNavId = `${navId}-drawer`
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  const [signingOut, setSigningOut] = useState(false)
  const { pins, collapsedGroups, togglePin, setGroupCollapsed } = useNavPrefs(userId)

  const salesAllowed = canUseSales(role)
  const groups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => !item.salesOnly || salesAllowed),
      })).filter((group) => group.items.length > 0),
    [salesAllowed]
  )

  // Pins in the order they were made. A pin whose destination has gone, or
  // that the role can no longer open, is skipped and left in storage.
  const pinnedItems = useMemo(() => {
    const byHref = new Map(groups.flatMap((group) => group.items).map((item) => [item.href, item] as const))
    return pins.flatMap((href) => {
      const item = byHref.get(href)
      return item ? [item] : []
    })
  }, [groups, pins])
  const pinnedHrefs = useMemo(() => new Set(pinnedItems.map((item) => item.href)), [pinnedItems])

  // Mobile drawer: Escape closes it, Tab stays inside it, and when it closes
  // (by Escape, the backdrop or choosing a destination) focus goes back to the
  // "Menu" button that opened it.
  useEffect(() => {
    if (!mobileOpen) return
    const menuButton = menuButtonRef.current
    const drawer = drawerRef.current
    drawer?.focus()

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setMobileOpen(false)
        return
      }
      if (event.key !== 'Tab' || !drawer) return
      const focusable = drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const current = document.activeElement
      const outside = !drawer.contains(current) || current === drawer
      if (event.shiftKey && (outside || current === first)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (outside || current === last)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      menuButton?.focus()
    }
  }, [mobileOpen])

  async function handleSignOut() {
    setSigningOut(true)
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  function renderItem(item: NavItem, rail: boolean, keyPrefix = '') {
    return (
      <NavLink
        key={`${keyPrefix}${item.href}`}
        href={item.href}
        label={item.label}
        icon={item.icon}
        active={item.match(pathname)}
        onClick={() => setMobileOpen(false)}
        collapsed={rail}
        badge={item.badgeKey ? badgeValues[item.badgeKey] : undefined}
        unread={item.badgeKey === 'mail' || item.badgeKey === 'messages'}
        mentionBadge={item.mention ? unreadMentionsCount : undefined}
        pin={rail ? undefined : { pinned: pinnedHrefs.has(item.href), onToggle: () => togglePin(item.href) }}
      />
    )
  }

  /**
   * What a collapsed group carries: 'unread' when unread mail or messages sit
   * inside it, 'count' for any other badge above zero or an unread mention,
   * otherwise nothing. A failed count (`null`) is not a count, so it lights
   * nothing.
   */
  function groupSignal(items: NavItem[]): 'unread' | 'count' | null {
    let signal: 'unread' | 'count' | null = null
    for (const item of items) {
      const value = item.badgeKey ? badgeValues[item.badgeKey] : undefined
      const hasCount = typeof value === 'number' && value > 0
      const hasMentions = !!item.mention && typeof unreadMentionsCount === 'number' && unreadMentionsCount > 0
      if (hasCount && (item.badgeKey === 'mail' || item.badgeKey === 'messages')) return 'unread'
      if (hasCount || hasMentions) signal = 'count'
    }
    return signal
  }

  // The icon rail has no room for headers, so it ignores collapsed groups and
  // shows every destination once: pinned ones first, then the rest by group.
  function renderRail() {
    const rest = groups
      .map((group) => ({ ...group, items: group.items.filter((item) => !pinnedHrefs.has(item.href)) }))
      .filter((group) => group.items.length > 0)

    return (
      <div className="flex flex-col items-center space-y-2 pb-6">
        {pinnedItems.length > 0 ? (
          <div className="flex flex-col items-center space-y-1">
            {pinnedItems.map((item) => renderItem(item, true, 'pin:'))}
          </div>
        ) : null}
        {rest.map((group, index) => (
          <div key={group.id} className="flex flex-col items-center">
            {index > 0 || pinnedItems.length > 0 ? <div className="my-1 h-px w-6 bg-[var(--border-light)]" /> : null}
            <div className="flex flex-col items-center space-y-1">
              {group.items.map((item) => renderItem(item, true))}
            </div>
          </div>
        ))}
      </div>
    )
  }

  // `idBase` keeps the header and region ids apart when the desktop rail and
  // the mobile drawer are both in the document.
  function renderGroups(idBase: string) {
    return (
      <div className="space-y-4 pb-6">
        {pinnedItems.length > 0 ? (
          <div>
            <p className="os-label flex min-h-8 items-center px-3">Pinned</p>
            <div className="space-y-0.5">{pinnedItems.map((item) => renderItem(item, false, 'pin:'))}</div>
          </div>
        ) : null}
        {groups.map((group) => {
          if (!group.header) {
            return (
              <div key={group.id} className="space-y-0.5">
                {group.items.map((item) => renderItem(item, false))}
              </div>
            )
          }

          // A group holding the page you are on is drawn open whatever was
          // saved, so the current page never disappears from the nav.
          const holdsCurrentPage = group.items.some((item) => item.match(pathname))
          const savedCollapsed = collapsedGroups[group.id] ?? group.defaultCollapsed ?? false
          const open = holdsCurrentPage || !savedCollapsed
          const signal = open ? null : groupSignal(group.items)
          const regionId = `${idBase}-${group.id}`

          return (
            <div key={group.id}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={regionId}
                // Save what the click asks for: closing an open group, opening
                // a closed one. While the group holds the current page it stays
                // drawn open, and the saved choice applies once you leave it.
                onClick={() => setGroupCollapsed(group.id, open)}
                title={holdsCurrentPage ? 'Stays open while you are on one of its pages' : undefined}
                className={`group/header flex min-h-8 w-full items-center gap-2 rounded-control px-3 text-left transition hover:bg-[var(--surface-2)] ${FOCUS_RING}`}
              >
                <span className="os-label group-hover/header:text-[var(--text-2)]!">{group.header}</span>
                {signal ? (
                  <>
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-pill ${signal === 'unread' ? 'bg-[var(--blue)]' : 'bg-[var(--text-2)]'}`}
                    />
                    <span className="sr-only">{signal === 'unread' ? 'has unread items' : 'has items with counts'}</span>
                  </>
                ) : null}
                <IconChevron open={open} />
              </button>
              <div id={regionId} hidden={!open} className="space-y-0.5">
                {open ? group.items.map((item) => renderItem(item, false)) : null}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  // Rendered twice: the desktop rail, and the mobile drawer. The drawer is
  // always full width with labels, whatever the desktop rail is set to.
  function renderPanel(mode: 'desktop' | 'drawer') {
    const rail = mode === 'desktop' && collapsed
    const toggle = mode === 'desktop' ? onToggle : undefined

    return (
      <aside
        // Width comes from --os-sidebar-w on the shell root, and is not
        // transitioned: see the `.os-shell` block in globals.css.
        // `th-dark` remaps the working tokens for the navy ground, so nothing in
        // here names a light or dark colour directly.
        className="th-dark os-sidebar-panel pointer-events-auto flex h-screen flex-col overflow-hidden border-r border-[var(--border)] bg-[linear-gradient(180deg,var(--navy),var(--navy-deep))]"
      >
        <div className={`flex flex-shrink-0 items-center ${rail ? 'justify-center px-2 pb-2 pt-4' : 'justify-between px-5 pb-4 pt-5'}`}>
          <Link
            href="/dashboard"
            onClick={() => setMobileOpen(false)}
            aria-label="Trailhead Holdings: dashboard"
            title={rail ? 'Dashboard' : undefined}
            className={`rounded-control ${FOCUS_RING}`}
          >
            <TrailheadLogo variant="reverse" markOnly={rail} size={rail ? 28 : 34} />
          </Link>
          {toggle && !rail ? (
            <div className="ml-2 flex-shrink-0">
              <CollapseToggle collapsed={rail} onToggle={toggle} />
            </div>
          ) : null}
        </div>

        {toggle && rail ? (
          <div className="flex justify-center pb-1">
            <CollapseToggle collapsed={rail} onToggle={toggle} />
          </div>
        ) : null}

        <nav aria-label="Primary" className={`flex-1 overflow-y-auto py-2 ${rail ? 'px-1.5' : 'px-3'}`}>
          {rail ? renderRail() : renderGroups(`${navId}-${mode}`)}
        </nav>

        <div className={`flex-shrink-0 space-y-1 border-t border-[var(--border)] ${rail ? 'p-2' : 'p-3'}`}>
          <NavLink
            href="/settings"
            label="Settings"
            icon={<IconSettings className={ICON_CLASS} />}
            active={pathname.startsWith('/settings')}
            onClick={() => setMobileOpen(false)}
            collapsed={rail}
          />
          {rail ? (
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
  }

  return (
    <>
      {/* The wrapper carries md:hidden: `.btn` sets its own display. */}
      <div className="fixed left-4 top-3 z-40 md:hidden">
        <button
          ref={menuButtonRef}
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
        {renderPanel('desktop')}
      </div>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-[var(--navy)]/45"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          />
          {/* The drawer sets its own --os-sidebar-w, so it is full width even
              when the desktop rail was left collapsed. */}
          <div
            id={mobileNavId}
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            tabIndex={-1}
            className="relative h-full max-w-[18rem] outline-none [--os-sidebar-w:18rem]"
          >
            {renderPanel('drawer')}
          </div>
        </div>
      ) : null}
    </>
  )
}
