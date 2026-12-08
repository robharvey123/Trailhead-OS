'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { removeTeamAccess, resendSignInLink } from '@/app/(os)/settings/team/actions'

/** Send a fresh sign-in link, or turn the person's access off. */
export default function TeamMemberActions({ userId, firstName, hasSignedIn }: { userId: string; firstName: string; hasSignedIn: boolean }) {
  const router = useRouter()
  const [message, setMessage] = useState<string | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()

  function resend() {
    setMessage(null)
    startTransition(async () => {
      const res = await resendSignInLink(userId)
      if (!res.ok) return setMessage(res.error)
      setMessage(res.emailed ? `Sign-in link emailed to ${firstName}.` : 'The email did not send. Copy this link to them instead.')
      setLink(res.emailed ? null : res.link ?? null)
    })
  }

  function remove() {
    startTransition(async () => {
      const res = await removeTeamAccess(userId)
      if (!res.ok) return setMessage(res.error)
      router.push('/settings/team')
    })
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={resend} disabled={pending}>
          {hasSignedIn ? 'Send sign-in link' : 'Resend invite'}
        </button>
        {confirming ? (
          <button type="button" className="btn btn-danger btn-sm" onClick={remove} disabled={pending}>
            Yes, remove {firstName}&apos;s access
          </button>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(true)} disabled={pending}>
            Remove access
          </button>
        )}
      </div>
      {message ? <p className="text-sm text-[color:var(--text-2)]" role="status">{message}</p> : null}
      {link ? <input readOnly value={link} className="os-input w-full max-w-md text-xs" onFocus={(e) => e.currentTarget.select()} /> : null}
    </div>
  )
}
