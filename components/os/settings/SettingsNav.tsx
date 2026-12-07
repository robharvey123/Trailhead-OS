'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from '@/lib/settings/sections'

/**
 * Section nav for Settings. A grouped list on the left from md up, a
 * scrolling pill strip on phones.
 */
export default function SettingsNav({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname()
  const sections = SETTINGS_SECTIONS.filter((s) => isAdmin || !s.adminOnly)
  const isActive = (slug: string) => pathname === `/settings/${slug}` || pathname.startsWith(`/settings/${slug}/`)

  return (
    <>
      <nav aria-label="Settings" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 md:hidden">
        {sections.map((s) => (
          <Link
            key={s.slug}
            href={`/settings/${s.slug}`}
            aria-current={isActive(s.slug) ? 'page' : undefined}
            className={`shrink-0 rounded-pill border px-4 py-2 text-sm no-underline transition ${
              isActive(s.slug)
                ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] font-semibold text-[color:var(--accent-strong)]'
                : 'border-[color:var(--border)] bg-[var(--bg)] text-[color:var(--text-2)]'
            }`}
          >
            {s.label}
          </Link>
        ))}
      </nav>

      <nav aria-label="Settings" className="sticky top-6 hidden space-y-5 md:block">
        {SETTINGS_GROUPS.map((group) => {
          const items = sections.filter((s) => s.group === group)
          if (items.length === 0) return null
          return (
            <div key={group}>
              <p className="os-label mb-1.5 px-3">{group}</p>
              <ul className="space-y-0.5">
                {items.map((s) => {
                  const active = isActive(s.slug)
                  return (
                    <li key={s.slug}>
                      <Link
                        href={`/settings/${s.slug}`}
                        aria-current={active ? 'page' : undefined}
                        className={`relative block rounded-control px-3 py-2 text-sm no-underline transition ${
                          active
                            ? 'bg-[var(--accent-dim)] font-semibold text-[color:var(--accent-strong)]'
                            : 'text-[color:var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[color:var(--text)]'
                        }`}
                      >
                        {active ? <span aria-hidden="true" className="absolute inset-y-1.5 left-0 w-[3px] rounded-pill bg-[var(--accent)]" /> : null}
                        {s.label}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </nav>
    </>
  )
}
