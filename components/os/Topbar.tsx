'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import TimerBar from '@/components/time/TimerBar'
import { useBreadcrumbLabels } from './Breadcrumbs'

/**
 * The OS had no top chrome at all, so every page invented its own header and
 * there was nowhere for search or a breadcrumb to live. This is that place:
 * where am I, and how do I get anywhere else.
 */

/** Route segments that are ids rather than words. */
const ID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-|^\d+$/i

/** How long an id waits for its page to register a name before the short id shows. */
const LABEL_WAIT_MS = 1500

const LABELS: Record<string, string> = {
  api: 'API',
}

/**
 * Segments that are not a plain "word that links to its own page".
 *
 * Each rule is matched against the path up to and including the segment, and
 * `*` stands for any one segment (usually a record id).
 *   hide   purely structural, left out of the trail
 *   text   shown, but no page lives at that address, so it is not a link
 *   label  a different name from the one in the URL
 *   href   a different destination from the one in the URL
 *
 * The `text` rows are the intermediate addresses that have no page of their
 * own. Add a row here when a new route nests under a folder with no page.
 */
interface SegmentRule {
  hide?: true
  text?: true
  label?: string
  href?: string
}

const SEGMENT_RULES: Array<[pattern: string, rule: SegmentRule]> = [
  ['crm', { hide: true }],
  ['os', { hide: true }],
  ['projects/records', { hide: true }],
  ['my-work', { label: 'Tasks', href: '/tasks' }],
  ['reports', { text: true }],
  ['admin', { text: true }],
  ['os/blog/*', { text: true }],
  ['growth/*/pages', { text: true }],
  ['projects/records/*/tasks', { text: true }],
  ['engagements/*/weekly-update', { text: true }],
]

function ruleFor(path: string[]): SegmentRule | undefined {
  return SEGMENT_RULES.find(([pattern]) => {
    const parts = pattern.split('/')
    return parts.length === path.length && parts.every((part, index) => part === '*' || part === path[index])
  })?.[1]
}

function wordFor(segment: string) {
  if (LABELS[segment]) return LABELS[segment]
  return segment.charAt(0).toUpperCase() + segment.slice(1).replace(/-/g, ' ')
}

interface Crumb {
  key: string
  label: string
  /** Null when no page lives at this address. */
  href: string | null
}

export default function Topbar({ onOpenSearch }: { onOpenSearch: () => void }) {
  const pathname = usePathname()
  const labels = useBreadcrumbLabels()
  const segments = pathname.split('/').filter(Boolean)

  // An id shows "Loading" until its page registers the record's name. If
  // nothing has registered a little while after arriving on the path, the
  // short id shows in its place. Keyed by path, so it resets on navigation.
  const [waitedFor, setWaitedFor] = useState<string | null>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => setWaitedFor(pathname), LABEL_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [pathname])
  const gaveUpWaiting = waitedFor === pathname

  const crumbs: Crumb[] = []
  segments.forEach((segment, index) => {
    const path = segments.slice(0, index + 1)
    const rule = ruleFor(path)
    if (rule?.hide) return
    const registered = labels[segment]
    const label =
      registered ??
      rule?.label ??
      (ID_LIKE.test(segment) ? (gaveUpWaiting ? segment.slice(0, 8) : 'Loading') : wordFor(segment))
    crumbs.push({
      key: path.join('/'),
      label,
      href: rule?.text ? null : (rule?.href ?? '/' + path.join('/')),
    })
  })

  return (
    <div className="sticky top-0 z-30 flex h-12 items-center justify-between gap-4 border-b border-[color:var(--border)] bg-[var(--bg)]/95 px-4 backdrop-blur md:px-6 lg:px-8">
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm">
          <li className="shrink-0">
            <Link href="/dashboard" className="text-[color:var(--text-3)] transition hover:text-[color:var(--text)]">
              OS
            </Link>
          </li>
          {crumbs.map((crumb, index) => {
            const isLast = index === crumbs.length - 1
            return (
              <li key={crumb.key} className={`flex min-w-0 items-center gap-1.5 ${isLast ? '' : 'max-w-[16rem]'}`}>
                <span aria-hidden="true" className="text-[color:var(--text-3)]">/</span>
                {isLast ? (
                  <span aria-current="page" title={crumb.label} className="truncate font-medium text-[color:var(--text)]">
                    {crumb.label}
                  </span>
                ) : crumb.href ? (
                  <Link
                    href={crumb.href}
                    title={crumb.label}
                    className="truncate text-[color:var(--text-3)] transition hover:text-[color:var(--text)]"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span title={crumb.label} className="truncate text-[color:var(--text-3)]">
                    {crumb.label}
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      </nav>

      <div className="flex min-w-0 items-center gap-2">
      <TimerBar />
      <button
        type="button"
        onClick={onOpenSearch}
        className="flex shrink-0 items-center gap-2 rounded-control border border-[color:var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm text-[color:var(--text-3)] transition hover:border-[color:var(--border-light)] hover:text-[color:var(--text-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus)]"
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span className="hidden sm:inline">Search</span>
        <kbd className="os-mono hidden rounded-control border border-[color:var(--border)] px-1.5 py-0.5 text-[10px] sm:inline">
          ⌘K
        </kbd>
      </button>
      </div>
    </div>
  )
}
