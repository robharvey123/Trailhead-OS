'use client'

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

export type SaveResult = { error?: string }

function snapshot(form: HTMLFormElement): string {
  const pairs: string[] = []
  new FormData(form).forEach((value, key) => {
    pairs.push(`${key}=${typeof value === 'string' ? value : value.name}`)
  })
  return pairs.join('&')
}

/**
 * The save behaviour every settings card shares. Fields are plain inputs with
 * defaultValue. Save stays disabled until something changes, Discard puts the
 * saved values back, and the footer says what happened.
 */
export default function SettingsForm({
  save,
  children,
  saveLabel = 'Save',
}: {
  save: (formData: FormData) => Promise<SaveResult>
  children: ReactNode
  saveLabel?: string
}) {
  const router = useRouter()
  const formRef = useRef<HTMLFormElement>(null)
  const savedRef = useRef('')
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    if (formRef.current) savedRef.current = snapshot(formRef.current)
  }, [])

  const check = useCallback(() => {
    if (!formRef.current) return
    const next = snapshot(formRef.current) !== savedRef.current
    setDirty(next)
    if (next) setSavedAt(null)
  }, [])

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    setError(null)
    startTransition(async () => {
      const result = await save(data)
      if (result.error) {
        setError(result.error)
        return
      }
      savedRef.current = snapshot(form)
      setDirty(false)
      setSavedAt(Date.now())
      router.refresh()
    })
  }

  function discard() {
    formRef.current?.reset()
    setError(null)
    // reset() fires no input event, so re-check once the DOM has the old values.
    requestAnimationFrame(check)
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} onInput={check} onChange={check} noValidate={false}>
      {children}
      <div className="-mx-5 -mb-5 mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--border)] bg-[var(--surface)] px-5 py-3 sm:-mx-6 sm:px-6">
        <p className="text-sm" role="status" aria-live="polite">
          {error ? (
            <span className="text-[color:var(--red-strong)]">{error}</span>
          ) : dirty ? (
            <span className="text-[color:var(--amber-strong)]">Unsaved changes</span>
          ) : savedAt ? (
            <span className="text-[color:var(--green-strong)]">Saved</span>
          ) : (
            <span className="text-[color:var(--text-3)]">All changes saved</span>
          )}
        </p>
        <div className="flex items-center gap-2">
          {dirty ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={discard} disabled={pending}>
              Discard
            </button>
          ) : null}
          <button type="submit" className="btn btn-primary btn-sm" disabled={!dirty || pending}>
            {pending ? 'Saving…' : saveLabel}
          </button>
        </div>
      </div>
    </form>
  )
}
