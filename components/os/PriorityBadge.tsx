import { getPriorityClasses } from '@/lib/os'

interface PriorityBadgeProps {
  priority?: string | null
  className?: string
}

export default function PriorityBadge({
  priority = 'medium',
  className = '',
}: PriorityBadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-chip border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.09em] ${getPriorityClasses(priority)} ${className}`.trim()}
    >
      {priority}
    </span>
  )
}
