'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import CommandPalette from './CommandPalette'
import TimerProvider from '@/components/time/TimerProvider'
import PushPromptBanner from '@/components/notifications/PushPromptBanner'
import CallProvider, { useCallDockSide } from './calls/CallProvider'
import PhoneCallProvider from '@/components/calls/PhoneCallProvider'
import RecorderProvider from '@/components/recorder/RecorderProvider'
import CallPrompt from '@/components/recorder/CallPrompt'

interface OsShellProps {
  // `null` = the count query failed. Rendered as a warning glyph, not a zero.
  newEnquiryCount: number | null
  activeQuoteCount: number | null
  unreadTaskCount?: number | null
  unreadMailCount?: number | null
  newLeadCount?: number | null
  /** Pending agent approvals. */
  pendingAgentApprovals?: number | null
  userId?: string
  /** Shows the owner-only Build link. */
  isOwner?: boolean
  children: ReactNode
}

export default function OsShell({
  newEnquiryCount,
  activeQuoteCount,
  unreadTaskCount = 0,
  unreadMailCount = 0,
  newLeadCount = 0,
  pendingAgentApprovals = 0,
  userId,
  isOwner = false,
  children,
}: OsShellProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  // ⌘K / Ctrl+K from anywhere in the OS, except while typing into a field.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'k' || !(event.metaKey || event.ctrlKey)) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      event.preventDefault()
      setSearchOpen((prev) => !prev)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const openSearch = useCallback(() => setSearchOpen(true), [])

  useEffect(() => {
    // A saved choice always wins. Without one, the sidebar follows the screen:
    // between the md and lg breakpoints (an unfolded foldable, a tablet in
    // portrait) the full 18rem sidebar would leave the page under 500px, so it
    // starts as the icon rail. Folding or rotating the device re-evaluates it.
    const narrow = window.matchMedia('(max-width: 1023px)')
    const apply = () => {
      const saved = window.localStorage.getItem('sidebar-collapsed')
      setCollapsed(saved === null ? narrow.matches : saved === 'true')
    }

    const frame = window.requestAnimationFrame(apply)
    narrow.addEventListener('change', apply)

    return () => {
      window.cancelAnimationFrame(frame)
      narrow.removeEventListener('change', apply)
    }
  }, [])

  function toggle() {
    setCollapsed((prev) => {
      localStorage.setItem('sidebar-collapsed', String(!prev))
      return !prev
    })
  }

  return (
    <TimerProvider>
    <RecorderProvider>
    <CallProvider>
    {/* `data-sidebar` drives --os-sidebar-w (globals.css), which both the sidebar
    // rail and <main>'s left padding read. Snapping it beats transitioning it:
        width/padding are layout properties, so the old 300ms transition reflowed
        the whole document every frame of a toggle. */}
    <div
      className="thmock os-shell min-h-screen bg-[var(--surface)]"
      data-sidebar={collapsed ? 'collapsed' : 'expanded'}
    >
      <PhoneCallProvider>
      {/* First tab stop on every OS page: jump the ~40-item sidebar. */}
      <a
        href="#os-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-pill focus:border focus:border-[var(--border)] focus:bg-[var(--bg)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--text)] focus:outline-2 focus:outline-offset-2 focus:outline-[var(--focus)]"
      >
        Skip to main content
      </a>
      <Sidebar
        newEnquiryCount={newEnquiryCount}
        activeQuoteCount={activeQuoteCount}
        unreadTaskCount={unreadTaskCount}
        unreadMailCount={unreadMailCount}
        newLeadCount={newLeadCount}
        pendingAgentApprovals={pendingAgentApprovals}
        isOwner={isOwner}
        collapsed={collapsed}
        onToggle={toggle}
      />
      <OsMain>
        <div className="min-h-screen w-full min-w-0 bg-[var(--surface)]">
          <Topbar onOpenSearch={openSearch} />
          <div className="w-full min-w-0 px-3 pb-8 pt-4 sm:px-4 sm:pt-6 md:px-6 lg:px-8">{children}</div>
        </div>
      </OsMain>
      <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
      {userId ? <PushPromptBanner userId={userId} /> : null}
      <CallPrompt />
    </PhoneCallProvider>
    </div>
    </CallProvider>
    </RecorderProvider>
    </TimerProvider>
  )
}

/** The page column. Makes room on the right while a call is docked beside it. */
function OsMain({ children }: { children: ReactNode }) {
  const docked = useCallDockSide()
  return (
    <main id="os-main" tabIndex={-1} className={`os-shell-main min-h-screen ${docked ? 'lg:pr-[26rem]' : ''}`}>
      {children}
    </main>
  )
}
