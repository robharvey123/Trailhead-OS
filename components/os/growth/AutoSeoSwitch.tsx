'use client'

import { useFormStatus } from 'react-dom'

function Toggle({ on, label }: { on: boolean; label: string }) {
  const { pending } = useFormStatus()
  return (
    <button
      type="submit"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={pending}
      className={`inline-flex min-h-11 items-center gap-2 text-sm font-medium ${pending ? 'opacity-60' : ''} ${on ? 'text-[var(--emerald-strong)]' : 'text-[color:var(--text-2)]'}`}
    >
      <span
        className={`relative h-6 w-11 shrink-0 rounded-full border transition ${on ? 'border-transparent bg-[var(--emerald-strong)]' : 'border-[color:var(--border-light)] bg-[var(--surface-2)]'}`}
        aria-hidden="true"
      >
        <span className={`absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
      <span className="w-7 text-left">{on ? 'On' : 'Off'}</span>
    </button>
  )
}

/** Automatic SEO on or off for one site. `action` is the server action already set to flip it. */
export function AutoSeoSwitch({ on, siteName, action }: { on: boolean; siteName: string; action: () => Promise<void> }) {
  return (
    <form action={action}>
      <Toggle on={on} label={`Automatic SEO for ${siteName}`} />
    </form>
  )
}
