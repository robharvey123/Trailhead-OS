/**
 * 8-week sparkline as inline SVG. Gaps (no value that week) break the line.
 * The last point is the scorecard week. No chart library.
 */
export default function Sparkline({
  values,
  width = 96,
  height = 24,
  label,
}: {
  values: Array<number | null>
  width?: number
  height?: number
  label: string
}) {
  const present = values.filter((v): v is number => v !== null)
  if (present.length === 0) {
    return <span className="text-xs text-[var(--text-3)]">no data</span>
  }
  const min = Math.min(...present)
  const max = Math.max(...present)
  const span = max - min || 1
  const pad = 3
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0
  const x = (i: number) => pad + i * step
  const y = (v: number) => (max === min ? height / 2 : pad + (height - pad * 2) * (1 - (v - min) / span))

  const segments: string[] = []
  let current = ''
  values.forEach((v, i) => {
    if (v === null) {
      if (current) segments.push(current)
      current = ''
      return
    }
    current += `${current ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
  })
  if (current) segments.push(current)
  const lastIndex = values.length - 1
  const last = values[lastIndex]

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="overflow-visible">
      {segments.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--accent)" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {values.map((v, i) => (v !== null && i !== lastIndex ? <circle key={`p${i}`} cx={x(i)} cy={y(v)} r={1.5} fill="var(--accent)" /> : null))}
      {last !== null ? <circle cx={x(lastIndex)} cy={y(last)} r={2.5} fill="var(--accent-strong)" /> : null}
    </svg>
  )
}
