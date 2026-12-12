export default function Loading() {
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="h-16 w-64 animate-pulse rounded-card bg-[var(--surface-2)]" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-16 animate-pulse rounded-card bg-[var(--surface-2)]" />
        ))}
      </div>
      <div className="h-80 animate-pulse rounded-card bg-[var(--surface-2)]" />
      <div className="h-96 animate-pulse rounded-card bg-[var(--surface-2)]" />
    </div>
  )
}
