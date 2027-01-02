export default function CommandCentreLoading() {
  return (
    <div className="space-y-6">
      <div className="h-10 w-56 animate-pulse rounded-card bg-[var(--surface-3)]" />
      <div className="h-96 animate-pulse rounded-card bg-[var(--surface-3)]" />
      <div className="grid gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-40 animate-pulse rounded-card bg-[var(--surface-2)]" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-64 animate-pulse rounded-card bg-[var(--surface-2)]" />
        ))}
      </div>
    </div>
  )
}
