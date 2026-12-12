'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'

export type BuildActionResult = { ok: boolean; message: string }

/** Run a Build page server action, keep its result sentence, refresh the page. */
export function useBuildAction() {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<BuildActionResult | null>(null)
  function run(action: () => Promise<BuildActionResult>, after?: (r: BuildActionResult) => void) {
    setResult(null)
    startTransition(async () => {
      try {
        const r = await action()
        setResult(r)
        after?.(r)
      } catch (err) {
        setResult({ ok: false, message: err instanceof Error ? err.message : 'Something went wrong.' })
      }
      router.refresh()
    })
  }
  return { pending, result, run, clear: () => setResult(null) }
}

export function ResultLine({ result }: { result: BuildActionResult | null }) {
  if (!result) return null
  return (
    <p role="status" className={`text-xs ${result.ok ? 'text-[color:var(--green-strong)]' : 'text-[color:var(--red-strong)]'}`}>
      {result.message}
    </p>
  )
}
