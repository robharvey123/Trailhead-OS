'use client'

// Opens TimeEntryForm with the given links locked. Fetches the option lists
// lazily so any page can mount this without prop-drilling accounts / projects /
// engagements / people / tasks. The form itself is loaded dynamically (no SSR)
// to avoid hydration mismatches from its new Date() defaults.

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import type { TimeEntryLedgerRow, TimeEntry } from '@/lib/types'
import type { TimeEntryFormOptions } from '@/components/os/TimeEntryForm'
import { useTimer } from './TimerProvider'

const TimeEntryForm = dynamic(() => import('@/components/os/TimeEntryForm'), { ssr: false })

export default function LogTimeButton({
  engagementId,
  projectId,
  taskId,
  label = '+ Log time',
  size = 'sm',
  className,
  mode = 'entry',
  assignEntry = null,
  onSaved,
  open: controlledOpen,
  onOpenChange,
}: {
  engagementId?: string | null
  projectId?: string | null
  taskId?: string | null
  label?: string
  size?: 'sm' | 'md'
  className?: string
  /** 'assign' re-files a RUNNING entry's links without stopping it. */
  mode?: 'entry' | 'assign'
  assignEntry?: TimeEntryLedgerRow | null
  onSaved?: (entry: TimeEntry) => void
  /**
   * Controlled use: pass `open` and `onOpenChange` to open the form from
   * somewhere else (the top bar's New menu). No trigger button is rendered.
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const router = useRouter()
  const { refresh } = useTimer()
  const [innerOpen, setInnerOpen] = useState(false)
  const controlled = controlledOpen !== undefined
  const open = controlled ? controlledOpen : innerOpen
  const [options, setOptions] = useState<TimeEntryFormOptions | null>(null)
  const [loading, setLoading] = useState(false)

  function setOpen(next: boolean) {
    if (!controlled) setInnerOpen(next)
    onOpenChange?.(next)
  }

  // Controlled: there is no trigger to call openForm, so the option lists
  // load when the owner asks for the form. A failed load closes it again and
  // says so, because nothing would otherwise appear.
  useEffect(() => {
    if (!controlledOpen || options) return
    let cancelled = false
    function fail() {
      if (cancelled) return
      toast.error('Could not open the time entry form. Try again.')
      onOpenChange?.(false)
    }
    fetch('/api/timesheet/options')
      .then((res) => (res.ok ? (res.json() as Promise<TimeEntryFormOptions>) : null))
      .then((data) => {
        if (cancelled) return
        if (data) setOptions(data)
        else fail()
      })
      .catch(fail)
    return () => {
      cancelled = true
    }
  }, [controlledOpen, options, onOpenChange])

  async function openForm() {
    setOpen(true)
    if (!options && !loading) {
      setLoading(true)
      try {
        const res = await fetch('/api/timesheet/options')
        if (res.ok) setOptions((await res.json()) as TimeEntryFormOptions)
      } finally {
        setLoading(false)
      }
    }
  }

  return (
    <>
      {controlled ? null : (
        <button type="button" className={className ?? `btn btn-ghost btn-${size}`} onClick={() => void openForm()}>
          {label}
        </button>
      )}
      {open && options ? (
        <TimeEntryForm
          entry={mode === 'assign' ? assignEntry : null}
          mode={mode}
          lock={{ engagement_id: engagementId ?? undefined, project_id: projectId ?? undefined, task_id: taskId ?? undefined }}
          accounts={options.accounts}
          projects={options.projects}
          engagements={options.engagements}
          people={options.people}
          tasks={options.tasks}
          defaultPersonId={options.defaultPersonId}
          onClose={() => setOpen(false)}
          onSaved={(entry) => {
            onSaved?.(entry)
            void refresh()
            router.refresh()
          }}
          onDeleted={() => {
            void refresh()
            router.refresh()
          }}
        />
      ) : null}
    </>
  )
}
