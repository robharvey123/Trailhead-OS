import { getWorkstreamColourClasses } from '@/lib/os'

interface WorkstreamBadgeProps {
  label?: string | null
  slug?: string | null
  colour?: string | null
  className?: string
}

export default function WorkstreamBadge({
  label,
  slug,
  colour,
  className = '',
}: WorkstreamBadgeProps) {
  const classes = getWorkstreamColourClasses(colour ?? slug)

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-chip border px-2 py-0.5 text-xs font-medium ${classes.badge} ${className}`.trim()}
    >
      <span className={`h-2 w-2 rounded-pill ${classes.dot}`} />
      {label ?? 'Unassigned'}
    </span>
  )
}
