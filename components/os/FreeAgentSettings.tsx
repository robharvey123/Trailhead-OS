'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { disconnectFreeAgentAction } from '@/app/(os)/settings/actions'

const PARAM_MESSAGES: Record<string, { type: 'success' | 'error'; text: string }> = {
  connected: { type: 'success', text: 'FreeAgent connected.' },
  error: { type: 'error', text: 'FreeAgent connection failed. Check the app credentials and redirect URI.' },
  config: { type: 'error', text: 'FreeAgent is not configured. Set the FREEAGENT_* env vars in Vercel and redeploy.' },
  forbidden: { type: 'error', text: 'Only an admin can connect FreeAgent.' },
}

export default function FreeAgentSettings({
  connected,
  connectedAt,
  configured,
}: {
  connected: boolean
  connectedAt: string | null
  configured: boolean
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    const result = searchParams.get('freeagent')
    if (!result) return
    const msg = PARAM_MESSAGES[result]
    if (msg) toast[msg.type](msg.text)
    // Clean the param so the toast doesn't re-fire on refresh.
    router.replace('/settings/integrations')
  }, [searchParams, router])

  const [busy, setBusy] = useState(false)
  function disconnect() {
    if (!confirm('Disconnect FreeAgent? Invoices already pushed stay in FreeAgent; new pushes will fail until you reconnect.')) return
    setBusy(true)
    startTransition(async () => {
      const res = await disconnectFreeAgentAction()
      if (res.error) toast.error(res.error)
      else { toast.success('FreeAgent disconnected.'); router.refresh() }
      setBusy(false)
    })
  }

  if (!configured) {
    return (
      <p className="rounded-control border border-[color:var(--border)] bg-[var(--surface-2)] p-3 text-sm text-[color:var(--text-2)]">
        Set <code>FREEAGENT_CLIENT_ID</code>, <code>FREEAGENT_CLIENT_SECRET</code> and <code>FREEAGENT_REDIRECT_URI</code> in Vercel, then redeploy.
      </p>
    )
  }

  return connected ? (
    <div className="flex flex-wrap items-center gap-3">
      {connectedAt ? (
        <span className="mr-auto text-xs text-[color:var(--text-3)]">Connected {new Date(connectedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
      ) : null}
      <a href="/api/freeagent/connect" className="btn btn-ghost btn-sm">
        Reconnect
      </a>
      <button type="button" onClick={disconnect} disabled={pending || busy} className="btn btn-danger btn-sm">
        {busy ? 'Disconnecting…' : 'Disconnect'}
      </button>
    </div>
  ) : (
    <a href="/api/freeagent/connect" className="btn btn-primary btn-sm">
      Connect FreeAgent
    </a>
  )
}
