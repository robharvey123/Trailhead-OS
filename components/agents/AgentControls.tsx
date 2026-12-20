'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { setAgentPermission, setAgentStatus } from '@/app/(os)/agents/actions'
import { PERMISSION_LABEL } from '@/lib/agents/format'
import { PERMISSION_LEVELS, type AgentStatus, type PermissionLevel } from '@/lib/agents/types'

/** Pause and Resume, plus the permission level for admins. */
export default function AgentControls({
  agentId,
  status,
  permissionLevel,
  isAdmin,
  showPermission = false,
}: {
  agentId: string
  status: AgentStatus
  permissionLevel: PermissionLevel
  isAdmin: boolean
  showPermission?: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()

  function run(fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) {
    start(async () => {
      const res = await fn()
      if (res.ok) {
        toast.success(res.message ?? 'Saved')
        router.refresh()
      } else {
        toast.error(res.error)
      }
    })
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {showPermission && isAdmin ? (
        <label className="flex items-center gap-2 text-xs text-[var(--text-3)]">
          <span className="sr-only">Permission level</span>
          <select
            className="filter-select"
            value={permissionLevel}
            disabled={pending}
            onChange={(e) => {
              const level = e.target.value as PermissionLevel
              run(() => setAgentPermission(agentId, level))
            }}
          >
            {PERMISSION_LEVELS.map((l) => (
              <option key={l} value={l}>
                {PERMISSION_LABEL[l]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {status === 'active' ? (
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => setAgentStatus(agentId, 'paused'))}>
          Pause
        </button>
      ) : status === 'paused' && isAdmin ? (
        <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => setAgentStatus(agentId, 'active'))}>
          Resume
        </button>
      ) : null}
    </div>
  )
}
