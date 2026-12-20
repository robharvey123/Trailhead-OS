import { NOT_READY } from '@/lib/agents/page'

export default function NotReady() {
  return (
    <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--text-3)]">{NOT_READY}</div>
  )
}
