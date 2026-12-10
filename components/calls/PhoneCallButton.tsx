'use client'

import type { ReactNode } from 'react'
import { telHref } from '@/lib/phone'
import { usePhoneCalls, type PhoneCallTarget } from './PhoneCallProvider'

/**
 * A tel: link that rings through the user's own phone (or their iPhone from a
 * Mac), then asks for the outcome when they come back to Trailhead. Only render
 * it for numbers the user is allowed to call: callers check CTPS eligibility.
 */
export default function PhoneCallButton({
  phone,
  label,
  contactId,
  accountId,
  salesScope,
  prompt = true,
  onDial,
  className = 'btn btn-primary btn-sm',
  children,
}: PhoneCallTarget & {
  /** false: just dial (the call queue logs inline instead). */
  prompt?: boolean
  onDial?: () => void
  className?: string
  children?: ReactNode
}) {
  const calls = usePhoneCalls()
  const href = telHref(phone)
  if (!href) return <span>{phone}</span>
  return (
    <a
      href={href}
      className={className}
      onClick={() => {
        onDial?.()
        if (prompt) calls?.begin({ phone, label, contactId, accountId, salesScope })
      }}
    >
      {children ?? `Call ${phone}`}
    </a>
  )
}
