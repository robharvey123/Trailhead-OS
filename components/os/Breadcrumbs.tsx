'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

/**
 * Lets a detail page tell the top bar what its record is called, so the
 * breadcrumb reads "Projects / Bright Fire app" and not "Projects / 3f9a2c1e".
 *
 * A page registers a label for one URL segment (usually the record id):
 *
 *   useBreadcrumbLabel(project.id, project.title)          // client component
 *   <BreadcrumbLabel segment={id} label={project.title} /> // server component
 *
 * The top bar reads the map and falls back to "Loading" until a label arrives.
 */
type Labels = Record<string, string>

interface BreadcrumbContextValue {
  labels: Labels
  setLabel: (segment: string, label: string) => void
  clearLabel: (segment: string) => void
}

const BreadcrumbContext = createContext<BreadcrumbContextValue | null>(null)

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [labels, setLabels] = useState<Labels>({})

  const setLabel = useCallback((segment: string, label: string) => {
    setLabels((current) => (current[segment] === label ? current : { ...current, [segment]: label }))
  }, [])

  const clearLabel = useCallback((segment: string) => {
    setLabels((current) => {
      if (!(segment in current)) return current
      const next = { ...current }
      delete next[segment]
      return next
    })
  }, [])

  const value = useMemo(() => ({ labels, setLabel, clearLabel }), [labels, setLabel, clearLabel])
  return <BreadcrumbContext.Provider value={value}>{children}</BreadcrumbContext.Provider>
}

/** Register the display name for a URL segment while this component is mounted. */
export function useBreadcrumbLabel(segment: string | null | undefined, label: string | null | undefined) {
  const context = useContext(BreadcrumbContext)
  const setLabel = context?.setLabel
  const clearLabel = context?.clearLabel

  useEffect(() => {
    if (!segment || !label || !setLabel || !clearLabel) return
    setLabel(segment, label)
    return () => clearLabel(segment)
  }, [segment, label, setLabel, clearLabel])
}

/** The same registration for a server component: render it anywhere on the page. */
export function BreadcrumbLabel({ segment, label }: { segment: string; label: string | null | undefined }) {
  useBreadcrumbLabel(segment, label)
  return null
}

/** The registered labels, for the top bar. Empty outside the OS shell. */
export function useBreadcrumbLabels(): Labels {
  return useContext(BreadcrumbContext)?.labels ?? {}
}
