'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { askPlanner } from '@/app/(os)/today/chat-actions'
import type { ChatTurn } from '@/lib/planner/chat'

const SUGGESTIONS = [
  "I'm out from 2 to 4",
  'What should I do first?',
  'Give me an hour of deep work this afternoon',
  'Move the sales block later',
]

/**
 * Chat with the planner about one day. It can explain the plan and change it
 * (move, add, remove, tick, pin, push, replan). The conversation is kept in
 * this browser tab for the day.
 */
export default function PlannerChat({ dateKey }: { dateKey: string }) {
  const router = useRouter()
  const storageKey = `th.plannerChat.${dateKey}`
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey)
      // Restoring from the tab's storage after mount; nothing to sync from props.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setTurns(JSON.parse(saved) as ChatTurn[])
    } catch {}
  }, [storageKey])

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(turns.slice(-30)))
    } catch {}
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [turns, storageKey])

  function send(message: string) {
    const m = message.trim()
    if (!m || pending) return
    const next: ChatTurn[] = [...turns, { role: 'user', text: m }]
    setTurns(next)
    setText('')
    setError(null)
    startTransition(async () => {
      const res = await askPlanner(dateKey, next)
      if (res.error) {
        setError(res.error)
      } else if (res.reply) {
        setTurns((t) => [...t, { role: 'assistant', text: res.reply! }])
      }
      if (res.changed) router.refresh()
    })
  }

  return (
    <section className="os-card flex min-w-0 flex-col p-4" aria-label="Ask the planner">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-sm font-semibold text-[var(--text)]">Ask the planner</h2>
        {turns.length ? (
          <button type="button" className="text-xs text-[var(--text-3)] hover:text-[var(--text)]" onClick={() => { setTurns([]); setError(null) }}>
            Clear
          </button>
        ) : null}
      </div>

      <div ref={listRef} className="mt-2 max-h-[340px] min-h-0 space-y-2 overflow-y-auto" aria-live="polite">
        {turns.length ? (
          turns.map((t, i) => (
            <p
              key={i}
              className={`m-0 whitespace-pre-wrap rounded-card px-3 py-2 text-[13px] leading-snug ${
                t.role === 'user'
                  ? 'ml-6 bg-[var(--accent-dim)] text-[var(--text)]'
                  : 'mr-2 border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]'
              }`}
            >
              {t.text}
            </p>
          ))
        ) : (
          <div className="space-y-2">
            <p className="m-0 text-xs text-[var(--text-3)]">Ask why something is where it is, or tell it what&apos;s changed. It moves things for you.</p>
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="tag-chip grey cursor-pointer border-0" onClick={() => setText(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {pending ? <p className="m-0 mr-2 px-3 py-2 text-[13px] text-[var(--text-3)]">Thinking…</p> : null}
        {error ? <p role="alert" className="m-0 text-xs text-[var(--rose,#b42318)]">{error}</p> : null}
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          send(text)
        }}
      >
        <label htmlFor="planner-chat" className="sr-only">Message the planner</label>
        <input
          id="planner-chat"
          className="os-input min-w-0 flex-1 text-sm"
          placeholder="e.g. Push the proposal to tomorrow"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={2000}
          autoComplete="off"
        />
        <button type="submit" className="btn btn-primary btn-sm shrink-0" disabled={pending || !text.trim()}>
          Send
        </button>
      </form>
    </section>
  )
}
