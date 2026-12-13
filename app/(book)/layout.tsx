import type { ReactNode } from 'react'

/** The public booking pages. No sign-in, no app shell, the OS design tokens. */
export default function BookLayout({ children }: { children: ReactNode }) {
  return <div className="thmock min-h-screen bg-[var(--surface)]">{children}</div>
}
