export default function Loading() {
  return (
    <div className="space-y-6">
      <div className="h-16 animate-pulse rounded-card bg-[var(--surface-2)]" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="h-64 animate-pulse rounded-card bg-[var(--surface-2)]" />
        <div className="h-64 animate-pulse rounded-card bg-[var(--surface-2)]" />
      </div>
      <div className="h-72 animate-pulse rounded-card bg-[var(--surface-2)]" />
    </div>
  )
}
