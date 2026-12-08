export default function Loading() {
  return (
    <div className="space-y-6">
      <div className="h-16 w-1/2 animate-pulse rounded-card bg-[var(--surface-2)]" />
      <div className="h-40 animate-pulse rounded-card bg-[var(--surface-2)]" />
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-card bg-[var(--surface-2)]" />
        ))}
      </div>
    </div>
  )
}
