'use client'

import { useState } from 'react'
import { extractPrompt } from '@/lib/tasks/copy-prompt'

/**
 * One-tap copy of a task's prompt: the text below the first `---` line, or the
 * whole description when there is no separator. Hidden when there is nothing to copy.
 */
export default function CopyPromptButton({ description }: { description: string | null }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const { text, hasSeparator } = extractPrompt(description)
  if (!text) return null

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      // Clipboard blocked: the text is still on screen to copy by hand.
      setState('failed')
    }
    window.setTimeout(() => setState('idle'), 1800)
  }

  const label = hasSeparator ? 'Copy prompt' : 'Copy'
  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="btn btn-sm normal-case tracking-normal"
      title={hasSeparator ? 'Copies everything below the --- line' : 'Copies the description'}
      aria-live="polite"
    >
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy blocked' : label}
    </button>
  )
}
