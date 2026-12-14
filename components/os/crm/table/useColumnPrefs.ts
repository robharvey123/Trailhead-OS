'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  CRM_COLUMNS_KEY,
  sanitizeVisibility,
  type ColumnMeta,
  type ColumnVisibility,
  type CrmTable,
} from '@/lib/crm/table-columns'

/**
 * Per-user column choice for a CRM table. Starts from what the server read out
 * of the user's metadata (no flash), saves back to user_metadata so it follows
 * the user to other devices.
 */
export function useColumnPrefs(table: CrmTable, columns: ColumnMeta[], initial: Record<string, unknown> | null | undefined) {
  const [visibility, setVisibility] = useState<ColumnVisibility>(() => sanitizeVisibility(initial, columns))
  const [saveError, setSaveError] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const persist = useCallback((next: ColumnVisibility) => {
    if (timer.current) clearTimeout(timer.current)
    // Debounced so ticking several boxes in a row is one write.
    timer.current = setTimeout(async () => {
      try {
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return
        const current = user.user_metadata?.[CRM_COLUMNS_KEY]
        const merged = {
          ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}),
          [table]: next,
        }
        const { error } = await supabase.auth.updateUser({ data: { [CRM_COLUMNS_KEY]: merged } })
        setSaveError(error ? 'Could not save your column choice.' : '')
      } catch {
        setSaveError('Could not save your column choice.')
      }
    }, 600)
  }, [table])

  const setColumn = useCallback((id: string, shown: boolean) => {
    setVisibility((prev) => {
      const next = { ...prev, [id]: shown }
      persist(next)
      return next
    })
  }, [persist])

  const reset = useCallback(() => {
    setVisibility({})
    persist({})
  }, [persist])

  return { visibility, setColumn, reset, saveError }
}
