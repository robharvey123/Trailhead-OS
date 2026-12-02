'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import RfiListClient from '@/components/rfi/admin/RfiListClient'
import { rfiFetch } from '@/components/rfi/admin/shared'
import type { RfiListRow } from '@/lib/rfi/server'

/** "Information requests" tab on an account, engagement or project. */
export default function LinkedRfis({ scope, id }: { scope: 'account' | 'engagement' | 'project'; id: string }) {
  const [rows, setRows] = useState<RfiListRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const param = `${scope}_id=${encodeURIComponent(id)}`

  const load = useCallback(async () => {
    try {
      const data = await rfiFetch<{ requests: RfiListRow[] }>(`/api/rfi?${param}&include_archived=1`)
      setRows(data.requests)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load information requests.')
    }
  }, [param])

  useEffect(() => {
    let alive = true
    rfiFetch<{ requests: RfiListRow[] }>(`/api/rfi?${param}&include_archived=1`)
      .then((data) => alive && setRows(data.requests))
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'Could not load information requests.'))
    return () => {
      alive = false
    }
  }, [param])

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-[color:var(--text-2)]">Checklists sent to the client for content, files and logins.</p>
        <Link href={`/rfi/new?${param}`} className="btn btn-primary btn-sm">
          New request
        </Link>
      </div>
      {error ? <p className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}
      {rows === null && !error ? <p className="text-sm text-[color:var(--text-3)]">Loading</p> : null}
      {rows ? <RfiListClient rows={rows} showArchived compact={scope === 'account'} onChanged={() => void load()} /> : null}
    </div>
  )
}
